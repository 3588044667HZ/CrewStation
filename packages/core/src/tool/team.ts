export * as TeamTool from "./team"

import { ToolFailure } from "@opencode-ai/llm"
import { DateTime, Effect, Layer, Schema } from "effect"
import { desc, eq } from "drizzle-orm"
import { Database } from "../database/database"
import { makeLocationNode } from "../effect/app-node"
import { PermissionV2 } from "../permission"
import { optional } from "../schema"
import { fromRow } from "../session/info"
import { SessionExecution } from "../session/execution"
import { SessionMessage } from "../session/message"
import { SessionSchema } from "../session/schema"
import { SessionMessageTable, SessionTable } from "../session/sql"
import { SessionStore } from "../session/store"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "team"

const MAX_MEMBERS = 32
const MAX_OUTPUT_BYTES = 2048
const MAX_LAST_TEXT = 500
const TRUNCATED = "\n<!-- truncated -->"

export const description = `Inspect and control the team of subagents dispatched from this session.

Use this to check on members before they finish and to stop them when they are stuck, looping, or no longer useful.

Usage notes:
1. \`op: "status"\` (default scope: your direct child sessions, at most 32 listed) prints one compact line per member with \`id\`, \`agent\`, \`name\`, \`state\`, \`activity\`, \`quiet\`, \`waiting_permission\`, and \`tokens\`. Treat it as an on-demand snapshot, not a polling loop.
2. Pass \`session_id\` to add a detail block for one descendant member: the tail of its last text, any pending permission asks, and its last tool.
3. \`op: "stop"\` interrupts a member. Pass \`session_id\` for one target, or \`all: true\` to stop every descendant (partial results are reported). Give exactly one of the two.
4. Stopping a member interrupts its pending permission asks, so you do not need to resolve them first.
5. Members are subagent sessions; stopping applies to any descendant session, not only dispatched members.`

export const Input = Schema.Struct({
  op: Schema.Literals(["status", "stop"]).annotate({
    description: '"status" lists members; "stop" cancels members',
  }),
  session_id: optional(Schema.String).annotate({
    description: "op=stop: the member session to stop. op=status: the descendant to add a detail block for",
  }),
  all: optional(Schema.Boolean).annotate({
    description: "op=stop: stop every descendant of this session",
  }),
})
export type Input = typeof Input.Type

export const Metadata = Schema.Struct({
  members: optional(Schema.Int),
  listed: optional(Schema.Int),
  running: optional(Schema.Int),
  waitingPermission: optional(Schema.Int),
  stopped: optional(Schema.Int),
  failed: optional(Schema.Int),
})
export type Metadata = typeof Metadata.Type

export const Output = Schema.Struct({
  output: Schema.String,
  metadata: Metadata,
})
export type Output = typeof Output.Type

type StopResult = {
  readonly id: string
  readonly ok: boolean
  readonly reason?: string
}

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const permission = yield* PermissionV2.Service
    const store = yield* SessionStore.Service
    const execution = yield* SessionExecution.Service
    const db = (yield* Database.Service).db

    const listChildren = (parentID: SessionSchema.ID, limit: number) =>
      db
        .select()
        .from(SessionTable)
        .where(eq(SessionTable.parent_id, parentID))
        .orderBy(desc(SessionTable.time_created), desc(SessionTable.id))
        .limit(limit)
        .all()
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows.map(fromRow)),
        )
    const isDescendant = Effect.fnUntraced(function* (target: string, root: SessionSchema.ID) {
      let cursor = yield* store.get(SessionSchema.ID.make(target))
      while (cursor?.parentID) {
        if (cursor.parentID === root) return true
        cursor = yield* store.get(cursor.parentID)
      }
      return false
    })
    const collectDescendants = Effect.fnUntraced(function* (root: SessionSchema.ID) {
      const out: SessionSchema.Info[] = []
      let frontier = yield* listChildren(root, MAX_MEMBERS)
      while (frontier.length > 0 && out.length < MAX_MEMBERS) {
        const next: SessionSchema.Info[] = []
        for (const child of frontier) {
          if (out.length >= MAX_MEMBERS) break
          out.push(child)
          const remaining = MAX_MEMBERS - out.length
          if (remaining > 0) next.push(...(yield* listChildren(child.id, remaining)))
        }
        frontier = next
      }
      return out
    })

    const messagesFor = (sessionID: SessionSchema.ID, limit: number) =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(SessionMessageTable)
          .where(eq(SessionMessageTable.session_id, sessionID))
          .orderBy(desc(SessionMessageTable.seq))
          .limit(limit)
          .all()
          .pipe(Effect.orDie)
        return yield* Effect.forEach(rows.toReversed(), (row) =>
          Schema.decodeUnknownEffect(SessionMessage.Message)({ ...row.data, id: row.id, type: row.type }).pipe(
            Effect.catchTag("SchemaError", () => Effect.succeed(undefined)),
          ),
        ).pipe(Effect.map((messages) => messages.filter((message): message is SessionMessage.Message => !!message)))
      })

    const lastActivity = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      const message = (yield* messagesFor(sessionID, 1)).at(-1)
      if (!message) return { part: undefined, at: undefined }
      if (message.type !== "assistant") return { part: undefined, at: messageTime(message) }
      const part = message.content.at(-1)
      return { part, at: part ? (contentTime(part) ?? messageTime(message)) : messageTime(message) }
    })

    const renderMemberLine = Effect.fnUntraced(function* (
      child: SessionSchema.Info,
      pending: readonly PermissionV2.Request[],
      active: ReadonlySet<SessionSchema.ID>,
      now: number,
    ) {
      const state = active.has(child.id) ? "running" : "idle"
      const waitingPermission = pending.filter((request) => request.sessionID === child.id).length
      const tokens = tokenTotal(child.tokens)
      const { part, at } = yield* lastActivity(child.id)
      const attrs = [
        child.id,
        `agent=${child.agent ?? "-"}`,
        `name="${quote(stripSubagentSuffix(child.title))}"`,
        `state=${state}`,
        `activity=${part ? describeContent(part) : "-"}`,
        `quiet=${at === undefined ? "-" : duration(now - at)}`,
        ...(waitingPermission > 0 ? [`waiting_permission=${waitingPermission}`] : []),
        `tokens=${tokens}`,
      ]
      return { text: attrs.join(" "), state, waitingPermission }
    })

    const renderMemberDetail = Effect.fnUntraced(function* (
      member: SessionSchema.Info,
      pending: readonly PermissionV2.Request[],
    ) {
      const content = (yield* messagesFor(member.id, 20)).flatMap((message) =>
        message.type === "assistant" ? message.content : [],
      )
      const lastText = content.findLast((part): part is SessionMessage.AssistantText => part.type === "text")
      const lastTool = content.findLast((part): part is SessionMessage.AssistantTool => part.type === "tool")
      return [
        `<team_member id="${member.id}">`,
        ...(lastText ? [`<last_text>${truncateTail(lastText.text, MAX_LAST_TEXT)}</last_text>`] : []),
        ...pending
          .filter((request) => request.sessionID === member.id)
          .map(
            (request) =>
              `<pending_permission id="${request.id}" action="${request.action}" resources="${request.resources.join(",")}" />`,
          ),
        ...(lastTool ? [`<last_tool name="${lastTool.name}" state="${lastTool.state.status}" />`] : []),
        `</team_member>`,
      ]
    })

    const status = Effect.fn("TeamTool.status")(function* (input: Input, context: Tool.Context) {
      let detail: SessionSchema.Info | undefined
      if (input.session_id !== undefined) {
        if (!(yield* isDescendant(input.session_id, context.sessionID)))
          return yield* new ToolFailure({
            message: "team status session_id must be a descendant of this session",
          })
        detail = yield* store.get(SessionSchema.ID.make(input.session_id))
        if (!detail) return yield* new ToolFailure({ message: `Unknown session: ${input.session_id}` })
      }

      const children = yield* listChildren(context.sessionID, MAX_MEMBERS + 1)
      const listed = children.slice(0, MAX_MEMBERS)
      const omitted = children.length - listed.length
      const pending = yield* permission.list()
      const active = yield* execution.active
      const now = Date.now()
      const lines = yield* Effect.forEach(listed, (child) => renderMemberLine(child, pending, active, now))
      const running = lines.filter((line) => line.state === "running").length
      const waitingPermission = lines.filter((line) => line.waitingPermission > 0).length
      return {
        output: cap(
          [
            `<team_status members="${children.length}" running="${running}" waiting_permission="${waitingPermission}"${omitted > 0 ? ` omitted="${omitted}"` : ""}>`,
            ...lines.map((line) => line.text),
            ...(detail ? yield* renderMemberDetail(detail, pending) : []),
            "</team_status>",
          ].join("\n"),
          MAX_OUTPUT_BYTES,
        ),
        metadata: {
          members: children.length,
          listed: listed.length,
          running,
          waitingPermission,
        },
      }
    })

    const stopOne = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      yield* execution.interrupt(sessionID)
      return { id: sessionID, ok: true as const }
    })

    const stop = Effect.fn("TeamTool.stop")(function* (input: Input, context: Tool.Context) {
      const hasSession = input.session_id !== undefined
      const hasAll = input.all === true
      if (hasSession && hasAll)
        return yield* new ToolFailure({ message: "team stop accepts either session_id or all, not both" })
      if (!hasSession && !hasAll) return yield* new ToolFailure({ message: "team stop requires session_id or all" })

      yield* permission
        .assert({
          action: name,
          resources: [input.session_id ?? context.sessionID],
          save: ["*"],
          metadata: { op: "stop" },
          sessionID: context.sessionID,
          agent: context.agent,
          source: { type: "tool", messageID: context.assistantMessageID, callID: context.toolCallID },
        })
        .pipe(Effect.mapError(() => new ToolFailure({ message: "Permission denied: team" })))

      if (hasAll) {
        const descendants = yield* collectDescendants(context.sessionID)
        const results = yield* Effect.forEach(descendants, (member) => stopOne(member.id))
        return renderStop(results)
      }

      const target = SessionSchema.ID.make(input.session_id!)
      if (!(yield* isDescendant(input.session_id!, context.sessionID)))
        return renderStop([{ id: target, ok: false, reason: "not a descendant of this session" }])
      return renderStop([yield* stopOne(target)])
    })

    yield* tools
      .register({
        [name]: Tool.make({
          description,
          input: Input,
          output: Output,
          structured: Metadata,
          toStructuredOutput: ({ output }) => output.metadata,
          toModelOutput: ({ output }) => [{ type: "text", text: output.output }],
          execute: (input, context) => (input.op === "status" ? status(input, context) : stop(input, context)),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/team",
  layer,
  deps: [ToolRegistry.node, PermissionV2.node, SessionStore.node, SessionExecution.node, Database.node],
})

function renderStop(results: readonly StopResult[]): Output {
  const stopped = results.filter((result) => result.ok).length
  const failed = results.length - stopped
  return {
    output: [
      `<team_stop stopped="${stopped}" failed="${failed}">`,
      ...results.map((result) =>
        result.ok ? `${result.id} stopped` : `${result.id} failed reason="${result.reason ?? "unknown"}"`,
      ),
      "</team_stop>",
    ].join("\n"),
    metadata: { stopped, failed },
  }
}

function describeContent(part: SessionMessage.AssistantContent): string {
  if (part.type === "tool") return `tool:${part.name}`
  if (part.type === "text") return "text"
  return "reasoning"
}

function contentTime(part: SessionMessage.AssistantContent): number | undefined {
  if (part.type === "tool") return DateTime.toEpochMillis(part.time.completed ?? part.time.ran ?? part.time.created)
  if (part.type === "reasoning") {
    if (!part.time) return undefined
    return DateTime.toEpochMillis(part.time.completed ?? part.time.created)
  }
  return undefined
}

function messageTime(message: SessionMessage.Message): number {
  if (message.type === "assistant" || message.type === "shell")
    return DateTime.toEpochMillis(message.time.completed ?? message.time.created)
  return DateTime.toEpochMillis(message.time.created)
}

function tokenTotal(tokens: SessionSchema.Info["tokens"]): number {
  const finite = (value: number) => (Number.isFinite(value) ? value : 0)
  return (
    finite(tokens.input) +
    finite(tokens.output) +
    finite(tokens.reasoning) +
    finite(tokens.cache.read) +
    finite(tokens.cache.write)
  )
}

function duration(ms: number): string {
  const value = Math.max(0, ms)
  if (value < 60_000) return `${Math.round(value / 1000)}s`
  if (value < 3_600_000) return `${Math.round(value / 60_000)}m`
  return `${Math.round(value / 3_600_000)}h`
}

function stripSubagentSuffix(title: string): string {
  return title.replace(/\s*\(@[^)]* subagent\)$/, "")
}

function quote(value: string): string {
  return value.replace(/["\r\n]+/g, " ").trim()
}

function truncateTail(text: string, max: number): string {
  return text.length <= max ? text : text.slice(-max)
}

function cap(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text
  const budget = maxBytes - Buffer.byteLength(TRUNCATED, "utf8")
  let slice = text.slice(0, budget)
  while (Buffer.byteLength(slice, "utf8") > budget) slice = slice.slice(0, -1)
  return slice + TRUNCATED
}
