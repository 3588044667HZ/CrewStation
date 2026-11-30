export * as AgentInboxTool from "./agent-inbox"

import { Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { optional } from "../schema"
import { Mailbox } from "../session/mailbox"
import { SessionSchema } from "../session/schema"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "agent_inbox"

export const description = `List peer messages delivered to this session.

Usage notes:
1. Results are ordered newest first and include the envelope id, sender, kind, hop, body, and delivery status.
2. status "queued" means the message has not entered this session yet; "delivered" means it was flushed as synthetic input.
3. Use unread_only to return only queued messages and limit to cap the result count.`

export const Input = Schema.Struct({
  unread_only: optional(Schema.Boolean).annotate({
    description: "Only return messages not yet admitted into this session (status queued)",
  }),
  limit: optional(Schema.Number).annotate({ description: "Maximum number of messages to return (default 50)" }),
})

const Message = Schema.Struct({
  id: Schema.String,
  rootSessionID: SessionSchema.ID,
  fromSessionID: SessionSchema.ID,
  fromAgent: optional(Schema.String),
  toSessionID: SessionSchema.ID,
  kind: Schema.String,
  body: Schema.String,
  hop: Schema.Int,
  replyTo: optional(Schema.String),
  status: Schema.String,
  timeCreated: Schema.Finite,
})

export const Output = Schema.Array(Message)
export type Output = typeof Output.Type

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const mailbox = yield* Mailbox.Service

    const run = Effect.fn("AgentInboxTool.execute")(function* (input: typeof Input.Type, context: Tool.Context) {
      return yield* mailbox.list({
        sessionID: context.sessionID,
        unreadOnly: input.unread_only,
        limit: input.limit,
      })
    })

    yield* tools
      .register({
        [name]: Tool.make({
          description,
          input: Input,
          output: Output,
          toModelOutput: ({ output }) => [{ type: "text", text: JSON.stringify(output) }],
          execute: (input, context) => run(input, context),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/agent-inbox",
  layer,
  deps: [ToolRegistry.node, Mailbox.node],
})
