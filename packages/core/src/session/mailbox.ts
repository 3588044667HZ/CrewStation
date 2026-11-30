export * as Mailbox from "./mailbox"
export * as SessionMailbox from "./mailbox"

import { Context, Effect, Layer } from "effect"
import { and, desc, eq } from "drizzle-orm"
import { Database } from "../database/database"
import { makeGlobalNode } from "../effect/app-node"
import { SessionSchema } from "./schema"
import { AgentMessageTable } from "./sql"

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
  readonly list: (input: {
    sessionID: SessionSchema.ID
    unreadOnly?: boolean
    limit?: number
  }) => Effect.Effect<Message[]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/SessionMailbox") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service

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

    return Service.of({ list })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node],
})
