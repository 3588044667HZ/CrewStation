export * as Blackboard from "./blackboard"
export * as SessionBlackboard from "./blackboard"

import { Context, Effect, Layer } from "effect"
import { and, asc, eq, like } from "drizzle-orm"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { SessionV2 } from "../session"
import { SessionSchema } from "./schema"
import { BlackboardTable } from "./sql"
import { SessionStore } from "./store"
import { rootOf } from "./tree"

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

export interface Interface {
  readonly get: (input: {
    sessionID: SessionSchema.ID
    key: string
  }) => Effect.Effect<Entry | undefined, SessionV2.NotFoundError>
  readonly list: (input: {
    sessionID: SessionSchema.ID
    prefix?: string
  }) => Effect.Effect<Entry[], SessionV2.NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/SessionBlackboard") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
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

    const get: Interface["get"] = Effect.fn("Blackboard.get")(function* (input) {
      const root = yield* rootOf(store, input.sessionID)
      const row = yield* db
        .select()
        .from(BlackboardTable)
        .where(and(eq(BlackboardTable.root_session_id, root.id), eq(BlackboardTable.key, input.key)))
        .get()
        .pipe(Effect.orDie)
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

    return Service.of({ get, list })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionStore.node],
})
