export * as AgentSendTool from "./agent-send"

import { ToolFailure } from "@opencode-ai/llm"
import { Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { PermissionV2 } from "../permission"
import { optional } from "../schema"
import { SessionExecution } from "../session/execution"
import { Mailbox } from "../session/mailbox"
import { SessionMessage } from "../session/message"
import { SessionSchema } from "../session/schema"
import { SessionStore } from "../session/store"
import { SessionTree } from "../session/tree"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "agent_send"

const DEFAULT_MAX_HOP = 8
const DEFAULT_MAX_BODY_BYTES = 8192
const DEFAULT_MAX_PER_MINUTE = 20
const RATE_WINDOW_MS = 60_000

export type Options = {
  maxHop: number
  maxBodyBytes: number
  maxPerMinute: number
  wakeIdle: boolean
}

const defaults: Options = {
  maxHop: DEFAULT_MAX_HOP,
  maxBodyBytes: DEFAULT_MAX_BODY_BYTES,
  maxPerMinute: DEFAULT_MAX_PER_MINUTE,
  wakeIdle: true,
}

export const description = `Send an asynchronous peer message to another session in this session tree.

Usage notes:
1. \`to\` accepts a sessionID, "parent", or "root". Cross-tree and self targets are rejected.
2. Messages are recorded in the recipient mailbox before delivery and remain auditable through agent_inbox.
3. A busy recipient always receives the message; an idle recipient is woken unless idle wakeup is disabled.
4. Hop, body size, and per-minute rate limits are enforced per sender.`

export const Input = Schema.Struct({
  to: Schema.String.annotate({
    description: 'Target within the same session tree: a sessionID, "parent", or "root"',
  }),
  message: Schema.String.annotate({ description: "Message body to deliver to the peer agent" }),
  kind: optional(Schema.Literals(["note", "question", "answer", "handoff"])).annotate({
    description: "Message kind, used only as a hint in the envelope",
  }),
  reply_to: optional(Schema.String).annotate({ description: "Peer-message id this message replies to" }),
})

export const Output = Schema.Struct({
  id: Schema.String,
  to: SessionSchema.ID,
  kind: Schema.String,
  hop: Schema.Int,
  queued: Schema.Boolean,
  delivered: Schema.Boolean,
})
export type Output = typeof Output.Type

export const toModelOutput = (output: { id: string; to: string; hop: number; delivered: boolean }) =>
  output.delivered
    ? `Delivered peer message ${output.id} to ${output.to} (hop ${output.hop}).`
    : `Queued peer message ${output.id} for ${output.to}; it will be delivered when the session next runs.`

export const layerWith = (options: Partial<Options> = {}) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const tools = yield* Tools.Service
      const store = yield* SessionStore.Service
      const mailbox = yield* Mailbox.Service
      const execution = yield* SessionExecution.Service
      const permission = yield* PermissionV2.Service
      const settings = { ...defaults, ...options }
      const sent = new Map<SessionSchema.ID, number[]>()

      const send = Effect.fn("AgentSendTool.execute")(function* (input: typeof Input.Type, context: Tool.Context) {
        if (Buffer.byteLength(input.message, "utf8") > settings.maxBodyBytes)
          return yield* new ToolFailure({ message: `Message exceeds the ${settings.maxBodyBytes} byte limit` })

        const sender = yield* store.get(context.sessionID)
        if (!sender) return yield* new ToolFailure({ message: `Unknown peer session: ${context.sessionID}` })
        const senderRoot = yield* SessionTree.rootOf(store, sender.id)
        const target = yield* resolveTarget({ to: input.to, sender, store })
        if (target.root.id !== senderRoot.id)
          return yield* new ToolFailure({ message: "Peer target is outside this session tree" })
        if (target.session.id === context.sessionID)
          return yield* new ToolFailure({ message: "Cannot send a peer message to the session itself" })

        yield* permission
          .assert({
            action: "agent_message",
            resources: ["*"],
            save: ["*"],
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.assistantMessageID, callID: context.toolCallID },
            metadata: { to: input.to, kind: input.kind ?? "note" },
          })
          .pipe(Effect.mapError(() => new ToolFailure({ message: "Permission denied: agent_send" })))

        const hop = (yield* mailbox.lastHop(context.sessionID)) + 1
        if (hop > settings.maxHop)
          return yield* new ToolFailure({
            message: `Peer message hop limit reached (${settings.maxHop}). Avoid forwarding messages in a loop.`,
          })

        const now = Date.now()
        const recent = (sent.get(context.sessionID) ?? []).filter((time) => now - time < RATE_WINDOW_MS)
        if (recent.length >= settings.maxPerMinute)
          return yield* new ToolFailure({
            message: `Rate limit reached (${settings.maxPerMinute} messages per minute); try again later.`,
          })
        sent.set(context.sessionID, [...recent, now])

        const id = SessionMessage.ID.create()
        const kind = input.kind ?? "note"
        yield* mailbox.record({
          id,
          fromSessionID: context.sessionID,
          fromAgent: context.agent,
          toSessionID: target.session.id,
          kind,
          body: input.message,
          hop,
          status: "queued",
          ...(input.reply_to === undefined ? {} : { replyTo: input.reply_to }),
        })

        const busy = (yield* execution.active).has(target.session.id)
        if (!busy && !settings.wakeIdle)
          return { id, to: target.session.id, kind, hop, queued: true, delivered: false } satisfies Output

        yield* mailbox.flush(target.session.id)
        yield* execution.wake(target.session.id)
        return { id, to: target.session.id, kind, hop, queued: false, delivered: true } satisfies Output
      })

      yield* tools
        .register({
          [name]: Tool.make({
            description,
            input: Input,
            output: Output,
            toModelOutput: ({ output }) => [{ type: "text", text: toModelOutput(output) }],
            execute: (input, context) =>
              send(input, context).pipe(
                Effect.catchTag("Session.NotFoundError", (error) =>
                  Effect.fail(new ToolFailure({ message: `Unknown peer session: ${error.sessionID}` })),
                ),
              ),
          }),
        })
        .pipe(Effect.orDie)
    }),
  )

export const nodeWith = (options: Partial<Options> = {}) =>
  makeLocationNode({
    name: "tool/agent-send",
    layer: layerWith(options),
    deps: [ToolRegistry.node, PermissionV2.node, SessionStore.node, Mailbox.node, SessionExecution.node],
  })

export const node = nodeWith()

function resolveTarget(input: { to: string; sender: SessionSchema.Info; store: SessionStore.Interface }) {
  return Effect.gen(function* () {
    if (input.to === "parent") {
      if (!input.sender.parentID) return yield* new ToolFailure({ message: "This session has no parent to message" })
      const session = yield* input.store.get(input.sender.parentID)
      if (!session) return yield* new ToolFailure({ message: `Unknown peer session: ${input.sender.parentID}` })
      return { session, root: yield* SessionTree.rootOf(input.store, session.id) }
    }
    if (input.to === "root") {
      const session = yield* SessionTree.rootOf(input.store, input.sender.id)
      return { session, root: session }
    }
    const session = yield* input.store.get(SessionSchema.ID.make(input.to))
    if (!session) return yield* new ToolFailure({ message: `Unknown peer session: ${input.to}` })
    return { session, root: yield* SessionTree.rootOf(input.store, session.id) }
  })
}
