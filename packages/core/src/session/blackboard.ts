export * as Blackboard from "./blackboard"
export * as SessionBlackboard from "./blackboard"

import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { and, asc, eq, like } from "drizzle-orm"
import { SessionEvent } from "@opencode-ai/schema/session-event"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { EventV2 } from "../event"
import { NotFoundError } from "./error"
import { SessionSchema } from "./schema"
import { BlackboardTable } from "./sql"
import { SessionStore } from "./store"
import { rootOf } from "./tree"

const DEFAULT_MAX_VALUE_BYTES = 65_536
const DEFAULT_MAX_KEYS = 256

export type Entry = {
  rootSessionID: SessionSchema.ID
  key: string
  value: string
  authorSessionID?: SessionSchema.ID
  authorAgent?: string
  version: number
  timeCreated: number
  timeUpdated: number
}

export class Error extends Schema.TaggedErrorClass<Error>()("SessionBlackboard.Error", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly put: (input: {
    sessionID: SessionSchema.ID
    key: string
    value: string
    mode?: "set" | "append"
    ifVersion?: number
    authorSessionID?: SessionSchema.ID
    authorAgent?: string
    maxValueBytes?: number
    maxKeys?: number
  }) => Effect.Effect<Entry, Error | NotFoundError>
  readonly get: (input: { sessionID: SessionSchema.ID; key: string }) => Effect.Effect<Entry | undefined, NotFoundError>
  readonly list: (input: { sessionID: SessionSchema.ID; prefix?: string }) => Effect.Effect<Entry[], NotFoundError>
  readonly remove: (input: { sessionID: SessionSchema.ID; key: string }) => Effect.Effect<void, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/SessionBlackboard") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const store = yield* SessionStore.Service

    const fromRow = (row: typeof BlackboardTable.$inferSelect): Entry => ({
      rootSessionID: SessionSchema.ID.make(row.root_session_id),
      key: row.key,
      value: row.value,
      ...(row.author_session_id === null ? {} : { authorSessionID: SessionSchema.ID.make(row.author_session_id) }),
      ...(row.author_agent === null ? {} : { authorAgent: row.author_agent }),
      version: row.version,
      timeCreated: row.time_created,
      timeUpdated: row.time_updated,
    })

    const getRow = Effect.fnUntraced(function* (rootSessionID: SessionSchema.ID, key: string) {
      return yield* db
        .select()
        .from(BlackboardTable)
        .where(and(eq(BlackboardTable.root_session_id, rootSessionID), eq(BlackboardTable.key, key)))
        .get()
        .pipe(Effect.orDie)
    })

    const publish = Effect.fnUntraced(function* (input: {
      root: SessionSchema.Info
      key: string
      version: number
      authorSessionID?: SessionSchema.ID
      authorAgent?: string
    }) {
      yield* events.publish(
        SessionEvent.BlackboardChanged,
        {
          timestamp: yield* DateTime.now,
          sessionID: input.root.id,
          key: input.key,
          version: input.version,
          ...(input.authorSessionID === undefined ? {} : { authorSessionID: input.authorSessionID }),
          ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        },
        { location: input.root.location },
      )
    })

    const put: Interface["put"] = Effect.fn("Blackboard.put")(function* (input) {
      const maxValueBytes = input.maxValueBytes ?? DEFAULT_MAX_VALUE_BYTES
      const maxKeys = input.maxKeys ?? DEFAULT_MAX_KEYS
      const root = yield* rootOf(store, input.sessionID)
      if (!input.key) return yield* new Error({ message: "Blackboard key is required" })
      if (Buffer.byteLength(input.value, "utf8") > maxValueBytes)
        return yield* new Error({ message: `Blackboard value exceeds ${maxValueBytes} bytes` })

      const existing = yield* getRow(root.id, input.key)
      if (input.ifVersion !== undefined && (existing?.version ?? 0) !== input.ifVersion)
        return yield* new Error({
          message: `Blackboard version conflict for "${input.key}": expected ${input.ifVersion}`,
        })

      const author = input.authorAgent ?? input.authorSessionID ?? "unknown"
      const value =
        input.mode === "append" && existing ? `${existing.value}\n\n---\n[${author}]\n${input.value}` : input.value
      if (Buffer.byteLength(value, "utf8") > maxValueBytes)
        return yield* new Error({ message: `Blackboard value exceeds ${maxValueBytes} bytes` })

      if (!existing) {
        const keys = yield* db
          .select({ key: BlackboardTable.key })
          .from(BlackboardTable)
          .where(eq(BlackboardTable.root_session_id, root.id))
          .all()
          .pipe(Effect.orDie)
        if (keys.length >= maxKeys) return yield* new Error({ message: `Blackboard key limit reached (${maxKeys})` })
      }

      const version = (existing?.version ?? 0) + 1
      const now = Date.now()
      const timeCreated = existing?.time_created ?? now
      yield* db
        .insert(BlackboardTable)
        .values({
          root_session_id: root.id,
          key: input.key,
          value,
          author_session_id: input.authorSessionID,
          author_agent: input.authorAgent,
          version,
          time_created: timeCreated,
          time_updated: now,
        })
        .onConflictDoUpdate({
          target: [BlackboardTable.root_session_id, BlackboardTable.key],
          set: {
            value,
            author_session_id: input.authorSessionID,
            author_agent: input.authorAgent,
            version,
            time_updated: now,
          },
        })
        .run()
        .pipe(Effect.orDie)

      yield* publish({
        root,
        key: input.key,
        version,
        authorSessionID: input.authorSessionID,
        authorAgent: input.authorAgent,
      })

      return {
        rootSessionID: root.id,
        key: input.key,
        value,
        ...(input.authorSessionID === undefined ? {} : { authorSessionID: input.authorSessionID }),
        ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        version,
        timeCreated,
        timeUpdated: now,
      } satisfies Entry
    })

    const get: Interface["get"] = Effect.fn("Blackboard.get")(function* (input) {
      const root = yield* rootOf(store, input.sessionID)
      const row = yield* getRow(root.id, input.key)
      return row ? fromRow(row) : undefined
    })

    const list: Interface["list"] = Effect.fn("Blackboard.list")(function* (input) {
      const root = yield* rootOf(store, input.sessionID)
      const where = input.prefix
        ? and(eq(BlackboardTable.root_session_id, root.id), like(BlackboardTable.key, `${input.prefix}%`))
        : eq(BlackboardTable.root_session_id, root.id)
      const rows = yield* db
        .select()
        .from(BlackboardTable)
        .where(where)
        .orderBy(asc(BlackboardTable.key))
        .all()
        .pipe(Effect.orDie)
      return rows.map(fromRow)
    })

    const remove: Interface["remove"] = Effect.fn("Blackboard.remove")(function* (input) {
      const root = yield* rootOf(store, input.sessionID)
      yield* db
        .delete(BlackboardTable)
        .where(and(eq(BlackboardTable.root_session_id, root.id), eq(BlackboardTable.key, input.key)))
        .run()
        .pipe(Effect.orDie)
    })

    return Service.of({ put, get, list, remove })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionStore.node, EventV2.node],
})
