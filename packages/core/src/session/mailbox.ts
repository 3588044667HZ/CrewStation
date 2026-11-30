export * as Mailbox from "./mailbox"
export * as SessionMailbox from "./mailbox"

import { Context, DateTime, Effect, Layer } from "effect"
import { and, desc, eq } from "drizzle-orm"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { EventV2 } from "../event"
import { NotFoundError } from "./error"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import { renderPeerMessage } from "./peer-message"
import { SessionSchema } from "./schema"
import { AgentMessageTable } from "./sql"
import { SessionStore } from "./store"
import { rootOf } from "./tree"

const DEFAULT_LIST_LIMIT = 50
const MAX_LIST_LIMIT = 500

export type Message = {
  id: string
  rootSessionID: SessionSchema.ID
  fromSessionID: SessionSchema.ID
  fromAgent?: string
  toSessionID: SessionSchema.ID
  kind: string
  body: string
  hop: number
  replyTo?: string
  status: string
  timeCreated: number
}

export interface Interface {
  readonly record: (input: {
    id: string
    fromSessionID: SessionSchema.ID
    fromAgent?: string
    toSessionID: SessionSchema.ID
    kind: string
    body: string
    hop: number
    replyTo?: string
    status?: string
  }) => Effect.Effect<Message, NotFoundError>
  readonly list: (input: {
    sessionID: SessionSchema.ID
    unreadOnly?: boolean
    limit?: number
  }) => Effect.Effect<Message[]>
  /** Hop of the most recent message delivered to this session, or 0. */
  readonly lastHop: (sessionID: SessionSchema.ID) => Effect.Effect<number>
  /** Atomically pulls queued messages for a session and marks them delivered. */
  readonly pullQueued: (sessionID: SessionSchema.ID) => Effect.Effect<Message[]>
  /** Updates the status of one message. */
  readonly mark: (id: string, status: string) => Effect.Effect<void>
  /** Pulls queued messages and publishes them as synthetic input for the session. */
  readonly flush: (sessionID: SessionSchema.ID) => Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/SessionMailbox") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const store = yield* SessionStore.Service

    const fromRow = (row: typeof AgentMessageTable.$inferSelect): Message => ({
      id: row.id,
      rootSessionID: SessionSchema.ID.make(row.root_session_id),
      fromSessionID: SessionSchema.ID.make(row.from_session_id),
      ...(row.from_agent === null ? {} : { fromAgent: row.from_agent }),
      toSessionID: SessionSchema.ID.make(row.to_session_id),
      kind: row.kind,
      body: row.body,
      hop: row.hop,
      ...(row.reply_to === null ? {} : { replyTo: row.reply_to }),
      status: row.status,
      timeCreated: row.time_created,
    })

    const record: Interface["record"] = Effect.fn("Mailbox.record")(function* (input) {
      const root = yield* rootOf(store, input.fromSessionID)
      const timestamp = yield* DateTime.now
      const now = DateTime.toEpochMillis(timestamp)
      const status = input.status ?? "delivered"
      yield* db
        .insert(AgentMessageTable)
        .values({
          id: input.id,
          root_session_id: root.id,
          from_session_id: input.fromSessionID,
          from_agent: input.fromAgent,
          to_session_id: input.toSessionID,
          kind: input.kind,
          body: input.body,
          hop: input.hop,
          reply_to: input.replyTo,
          status,
          time_created: now,
        })
        .run()
        .pipe(Effect.orDie)

      yield* events.publish(
        SessionEvent.AgentMessageSent,
        {
          timestamp,
          sessionID: root.id,
          messageID: input.id,
          from: input.fromSessionID,
          ...(input.fromAgent === undefined ? {} : { fromAgent: input.fromAgent }),
          to: input.toSessionID,
          kind: input.kind,
          hop: input.hop,
        },
        { location: root.location },
      )

      return {
        id: input.id,
        rootSessionID: root.id,
        fromSessionID: input.fromSessionID,
        ...(input.fromAgent === undefined ? {} : { fromAgent: input.fromAgent }),
        toSessionID: input.toSessionID,
        kind: input.kind,
        body: input.body,
        hop: input.hop,
        ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
        status,
        timeCreated: now,
      } satisfies Message
    })

    const list: Interface["list"] = Effect.fn("Mailbox.list")(function* (input) {
      const where = input.unreadOnly
        ? and(eq(AgentMessageTable.to_session_id, input.sessionID), eq(AgentMessageTable.status, "queued"))
        : eq(AgentMessageTable.to_session_id, input.sessionID)
      const rows = yield* db
        .select()
        .from(AgentMessageTable)
        .where(where)
        .orderBy(desc(AgentMessageTable.time_created), desc(AgentMessageTable.id))
        .limit(Math.max(1, Math.min(input.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT)))
        .all()
        .pipe(Effect.orDie)
      return rows.map(fromRow)
    })

    const lastHop: Interface["lastHop"] = Effect.fn("Mailbox.lastHop")(function* (sessionID) {
      const row = yield* db
        .select({ hop: AgentMessageTable.hop })
        .from(AgentMessageTable)
        .where(eq(AgentMessageTable.to_session_id, sessionID))
        .orderBy(desc(AgentMessageTable.time_created), desc(AgentMessageTable.id))
        .limit(1)
        .get()
        .pipe(Effect.orDie)
      return row?.hop ?? 0
    })

    const pullQueued: Interface["pullQueued"] = Effect.fn("Mailbox.pullQueued")(function* (sessionID) {
      const rows = yield* db
        .update(AgentMessageTable)
        .set({ status: "delivered" })
        .where(and(eq(AgentMessageTable.to_session_id, sessionID), eq(AgentMessageTable.status, "queued")))
        .returning()
        .all()
        .pipe(Effect.orDie)
      return rows
        .map(fromRow)
        .sort((left, right) => left.timeCreated - right.timeCreated || left.id.localeCompare(right.id))
    })

    const mark: Interface["mark"] = Effect.fn("Mailbox.mark")(function* (id, status) {
      yield* db
        .update(AgentMessageTable)
        .set({ status })
        .where(eq(AgentMessageTable.id, id))
        .run()
        .pipe(Effect.orDie, Effect.asVoid)
    })

    const flush: Interface["flush"] = Effect.fn("Mailbox.flush")(function* (sessionID) {
      const target = yield* store.get(sessionID)
      const messages = yield* pullQueued(sessionID)
      if (messages.length === 0) return 0
      for (const message of messages) {
        yield* events.publish(
          SessionEvent.Synthetic,
          {
            timestamp: yield* DateTime.now,
            sessionID,
            messageID: SessionMessage.ID.make(message.id),
            text: renderPeerMessage({
              id: message.id,
              kind: message.kind,
              hop: message.hop,
              from: { sessionID: message.fromSessionID, agent: message.fromAgent ?? "unknown" },
              to: { sessionID, agent: target?.agent },
              ...(message.replyTo === undefined ? {} : { replyTo: message.replyTo }),
              body: message.body,
            }),
          },
          target === undefined ? undefined : { location: target.location },
        )
      }
      return messages.length
    })

    return Service.of({ record, list, lastHop, pullQueued, mark, flush })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, EventV2.node, SessionStore.node],
})
