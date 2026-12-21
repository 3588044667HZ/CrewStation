import * as Tool from "./tool"
import DESCRIPTION from "./team.txt"
import { BackgroundJob } from "@/background/job"
import { Permission } from "@/permission"
import { Session } from "@/session/session"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { TeamTask } from "@/session/team-task"
import { SessionID } from "../session/schema"
import { PermissionV1 } from "@crewstation/core/v1/permission"
import { SessionV1 } from "@crewstation/core/v1/session"
import { Effect, Schema } from "effect"
import { TeamExperiment } from "../session/team-experiment"

const id = "team"
const MAX_MEMBERS = 32
const MAX_OUTPUT_BYTES = 2048
const MAX_WAIT_OUTPUT_BYTES = 6144
const MAX_LAST_TEXT = 500
const DEFAULT_WAIT_TIMEOUT_MS = 60_000
const MAX_WAIT_TIMEOUT_MS = 600_000
const TRUNCATED = "\n<!-- truncated -->"

export const Parameters = Schema.Struct({
  op: Schema.Literals(["status", "wait", "stop", "archive", "restore"]).annotate({
    description:
      '"status" lists active members; "wait" blocks until active members settle or timeout; "stop" cancels members; "archive" hides an idle member; "restore" makes an archived member active again',
  }),
  session_id: Schema.optional(Schema.String).annotate({
    description:
      "op=stop/archive/restore: the member session. op=status: the descendant to add a detail block for. op=wait: wait for this descendant only",
  }),
  all: Schema.optional(Schema.Boolean).annotate({
    description: "op=status: include inactive/completed members; op=stop: stop every descendant of this session",
  }),
  timeout_ms: Schema.optional(Schema.Number).annotate({
    description: `op=wait: maximum time to block in milliseconds (default ${DEFAULT_WAIT_TIMEOUT_MS}, max ${MAX_WAIT_TIMEOUT_MS})`,
  }),
})

export const TeamTool = Tool.define(
  id,
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const status = yield* SessionStatus.Service
    const permissions = yield* Permission.Service
    const background = yield* BackgroundJob.Service
    const runState = yield* SessionRunState.Service
    const teamTasks = yield* TeamTask.Service

    const getSession = (sessionID: SessionID) =>
      sessions.get(sessionID).pipe(Effect.catchCause(() => Effect.succeed(undefined)))

    // 沿 parentID 上溯判断 target 是否为 root 的后代（root 自身不算后代）
    const isDescendant = (target: string, root: SessionID) =>
      Effect.gen(function* () {
        let cursor = yield* getSession(SessionID.make(target))
        while (cursor?.parentID) {
          if (cursor.parentID === root) return true
          cursor = yield* getSession(cursor.parentID)
        }
        return false
      })

    // 广度优先收集全部后代，受 MAX_MEMBERS 上限约束
    const collectDescendants = (root: SessionID) =>
      Effect.gen(function* () {
        const out: Session.Info[] = []
        let frontier = yield* sessions.children(root)
        while (frontier.length > 0 && out.length < MAX_MEMBERS) {
          const next: Session.Info[] = []
          for (const child of frontier) {
            if (out.length >= MAX_MEMBERS) break
            out.push(child)
            next.push(...(yield* sessions.children(child.id)))
          }
          frontier = next
        }
        return out
      })

    const lastActivity = (sessionID: SessionID) =>
      Effect.gen(function* () {
        const messages = yield* sessions
          .messages({ sessionID, limit: 5 })
          .pipe(Effect.catchCause(() => Effect.succeed([] as SessionV1.WithParts[])))
        for (let index = messages.length - 1; index >= 0; index--) {
          const message = messages[index]
          if (!message) continue
          const meaningful = message.parts.findLast(isMeaningfulPart)
          if (meaningful) return { part: meaningful, at: partTime(meaningful) ?? messageTime(message) }
        }
        const message = messages.at(-1)
        if (!message) return { part: undefined, at: undefined }
        const part = message.parts.at(-1)
        return { part, at: (part ? partTime(part) : undefined) ?? messageTime(message) }
      })

    const renderMemberLine = (child: Session.Info, pending: readonly PermissionV1.Request[], now: number) =>
      Effect.gen(function* () {
        const job = yield* background.get(child.id)
        const state = job
          ? job.status
          : yield* status.get(child.id).pipe(Effect.map((item) => (item.type === "idle" ? "idle" : "running")))
        const waitingPermission = pending.filter((request) => request.sessionID === child.id).length
        const tokens = tokenTotals(child.tokens)
        const { part, at } = yield* lastActivity(child.id)
        const toolInput = part?.type === "tool" ? toolSummary(part) : undefined
        const heartbeatAt = at ?? job?.started_at ?? child.time.updated ?? child.time.created
        const activity = part ? describePart(part) : state === "running" ? "starting" : "idle"
        const elapsed =
          job && job.started_at !== undefined ? duration((job.completed_at ?? now) - job.started_at) : undefined
        const attrs = [
          child.id,
          `agent=${child.agent ?? "-"}`,
          `name="${quote(job?.title ?? stripSubagentSuffix(child.title))}"`,
          `state=${state}`,
          `activity=${activity}`,
          `quiet=${duration(now - heartbeatAt)}`,
          ...(waitingPermission > 0 ? [`waiting_permission=${waitingPermission}`] : []),
          ...(toolInput === undefined ? [] : [`tool_input="${quote(toolInput)}"`]),
          `tokens=${tokens.tokens}`,
          `cache_tokens=${tokens.cache}`,
          ...(elapsed === undefined ? [] : [`elapsed=${elapsed}`]),
        ]
        return { text: attrs.join(" "), state, waitingPermission, active: state === "running" }
      })

    const renderMemberDetail = (member: Session.Info, pending: readonly PermissionV1.Request[]) =>
      Effect.gen(function* () {
        const messages = yield* sessions
          .messages({ sessionID: member.id, limit: 20 })
          .pipe(Effect.catchCause(() => Effect.succeed([] as SessionV1.WithParts[])))
        const parts = messages.flatMap((item) => item.parts)
        const lastText = parts.findLast((part): part is SessionV1.TextPart => part.type === "text")
        const lastTool = parts.findLast((part): part is SessionV1.ToolPart => part.type === "tool")
        const lastToolInput = lastTool ? toolSummary(lastTool) : undefined
        return [
          `<team_member id="${member.id}">`,
          ...(lastText ? [`<last_text>${truncateTail(lastText.text, MAX_LAST_TEXT)}</last_text>`] : []),
          ...pending
            .filter((request) => request.sessionID === member.id)
            .map(
              (request) =>
                `<pending_permission id="${request.id}" permission="${request.permission}" patterns="${request.patterns.join(",")}" />`,
            ),
          ...(lastTool
            ? [
                `<last_tool name="${lastTool.tool}" state="${lastTool.state.status}"${lastToolInput === undefined ? "" : ` input="${quote(lastToolInput)}"`} />`,
              ]
            : []),
          `</team_member>`,
        ]
      })

    const statusOp = Effect.fn("TeamTool.status")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      let detail: Session.Info | undefined
      if (params.session_id !== undefined) {
        if (!(yield* isDescendant(params.session_id, ctx.sessionID)))
          return yield* Effect.fail(new Error("team status session_id must be a descendant of this session"))
        detail = yield* getSession(SessionID.make(params.session_id))
        if (!detail) return yield* Effect.fail(new Error(`Unknown session: ${params.session_id}`))
      }

      const children = (yield* sessions.children(ctx.sessionID)).filter((child) => child.time.archived === undefined)
      const pending = yield* permissions.list()
      const now = Date.now()
      const allLines = yield* Effect.forEach(children, (child) => renderMemberLine(child, pending, now))
      const visible = params.all === true ? allLines : allLines.filter((line) => line.active)
      const listed = visible.slice(0, MAX_MEMBERS)
      const hidden = allLines.length - visible.length
      const omitted = visible.length - listed.length
      const running = listed.filter((line) => line.state === "running").length
      const waitingPermission = listed.filter((line) => line.waitingPermission > 0).length
      const output = cap(
        [
          `<team_status members="${visible.length}" hidden="${hidden}" running="${running}" waiting_permission="${waitingPermission}"${omitted > 0 ? ` omitted="${omitted}"` : ""}>`,
          ...listed.map((line) => line.text),
          ...(detail ? yield* renderMemberDetail(detail, pending) : []),
          "</team_status>",
        ].join("\n"),
        MAX_OUTPUT_BYTES,
      )
      return {
        title: `team status (${visible.length} members${hidden > 0 ? `, ${hidden} hidden` : ""})`,
        metadata: { members: visible.length, hidden, listed: listed.length, running, waitingPermission },
        output,
      }
    })

    const waitOp = Effect.fn("TeamTool.wait")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      const requested = params.timeout_ms ?? DEFAULT_WAIT_TIMEOUT_MS
      if (!Number.isFinite(requested) || requested < 0)
        return yield* Effect.fail(new Error("team wait timeout_ms must be a non-negative number"))
      const timeout = Math.min(Math.floor(requested), MAX_WAIT_TIMEOUT_MS)
      const started = Date.now()
      const deadline = started + timeout

      let detail: Session.Info | undefined
      if (params.session_id !== undefined) {
        if (!(yield* isDescendant(params.session_id, ctx.sessionID)))
          return yield* Effect.fail(new Error("team wait session_id must be a descendant of this session"))
        detail = yield* getSession(SessionID.make(params.session_id))
        if (!detail) return yield* Effect.fail(new Error(`Unknown session: ${params.session_id}`))
      }

      const children = (yield* sessions.children(ctx.sessionID)).filter((child) => child.time.archived === undefined)
      const candidates = detail ? [detail] : children
      const active: Session.Info[] = []
      if (detail) {
        active.push(detail)
      } else {
        for (const child of candidates) {
          const job = yield* background.get(child.id)
          if (job) {
            if (job.status === "running") active.push(child)
            continue
          }
          const state = yield* status.get(child.id)
          if (state.type !== "idle") active.push(child)
        }
      }
      const targets = active.slice(0, MAX_MEMBERS)
      const results = yield* Effect.forEach(
        targets,
        (member) =>
          Effect.gen(function* () {
            const job = yield* background.get(member.id)
            if (!job) {
              if (timeout <= 0) return { member, timedOut: true }
              while (Date.now() < deadline) {
                const state = yield* status.get(member.id)
                if (state.type === "idle") return { member, timedOut: false }
                yield* Effect.sleep("250 millis")
              }
              return { member, timedOut: true }
            }
            if (job.status !== "running") return { member, timedOut: false }
            const waited = yield* background.wait({ id: member.id, timeout: Math.max(0, deadline - Date.now()) })
            return { member, timedOut: waited.timedOut }
          }),
        { concurrency: "unbounded" },
      )

      const now = Date.now()
      const pending = yield* permissions.list()
      const lines = yield* Effect.forEach(results, (result) => renderMemberLine(result.member, pending, now))
      const running = lines.filter((line) => line.state === "running").length
      const settled = results.filter((result) => !result.timedOut).length
      const state = results.length === 0 ? "idle" : settled === results.length ? "completed" : "timeout"
      const details = yield* Effect.forEach(results, (result) => {
        if (result.timedOut && params.session_id === undefined) return Effect.succeed([] as string[])
        return renderMemberDetail(result.member, pending).pipe(Effect.map((item) => item as string[]))
      })
      const output = cap(
        [
          `<team_wait state="${state}" waited="${results.length}" settled="${settled}" running="${running}" elapsed="${duration(now - started)}" timeout_ms="${timeout}">`,
          ...lines.map((line) => line.text),
          ...details.flat(),
          "</team_wait>",
        ].join("\n"),
        MAX_WAIT_OUTPUT_BYTES,
      )
      return {
        title: `team wait (${results.length} members, ${state})`,
        metadata: { waited: results.length, settled, running, state, timeoutMs: timeout, elapsedMs: now - started },
        output,
      }
    })

    const stopOne = (sessionID: SessionID) =>
      Effect.gen(function* () {
        yield* runState.cancel(sessionID)
        const job = yield* background.get(sessionID)
        if (job?.status === "running") yield* background.cancel(sessionID)
        return { id: sessionID, ok: true as const }
      }).pipe(Effect.catchCause(() => Effect.succeed({ id: sessionID, ok: false as const, reason: "stop failed" })))

    const stopOp = Effect.fn("TeamTool.stop")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      const hasSession = params.session_id !== undefined
      const hasAll = params.all === true
      if (hasSession && hasAll)
        return yield* Effect.fail(new Error("team stop accepts either session_id or all, not both"))
      if (!hasSession && !hasAll) return yield* Effect.fail(new Error("team stop requires session_id or all"))

      if (!ctx.extra?.bypassAgentCheck) {
        yield* ctx.ask({
          permission: "team",
          patterns: [params.session_id ?? ctx.sessionID],
          always: ["*"],
          metadata: { op: params.op },
        })
      }

      if (hasAll) {
        const descendants = yield* collectDescendants(ctx.sessionID)
        const results = yield* Effect.forEach(descendants, (member) => stopOne(member.id), {
          concurrency: "unbounded",
        })
        return renderStop(results)
      }

      const target = SessionID.make(params.session_id!)
      const descendant = yield* isDescendant(params.session_id!, ctx.sessionID)
      if (!descendant) return renderStop([{ id: target, ok: false, reason: "not a descendant of this session" }])
      return renderStop([yield* stopOne(target)])
    })

    const targetOp = Effect.fn("TeamTool.target")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      if (!params.session_id) return yield* Effect.fail(new Error(`team ${params.op} requires session_id`))
      if (!ctx.extra?.bypassAgentCheck) {
        yield* ctx.ask({
          permission: "team",
          patterns: [params.session_id],
          always: ["*"],
          metadata: { op: params.op },
        })
      }
      const target = SessionID.make(params.session_id)
      if (!(yield* isDescendant(params.session_id, ctx.sessionID)))
        return yield* Effect.fail(new Error(`team ${params.op} session_id must be a descendant of this session`))
      const member = yield* getSession(target)
      if (!member) return yield* Effect.fail(new Error(`Unknown session: ${params.session_id}`))

      if (params.op === "archive") {
        if (member.time.archived !== undefined)
          return yield* Effect.fail(new Error(`Session already archived: ${params.session_id}`))
        const job = yield* background.get(target)
        const owners = [
          ...new Set(
            [target, stripSubagentSuffix(member.title), job?.title, subagentName(member)].filter(
              (value): value is string => typeof value === "string" && value.trim().length > 0,
            ),
          ),
        ]
        const unfinished = yield* teamTasks.unfinishedOwnedBy({ sessionID: ctx.sessionID, owners })
        if (unfinished.length > 0) {
          const list = unfinished.map((task) => `${task.id}(${task.status})`).join(", ")
          return yield* Effect.fail(
            new Error(`Cannot archive ${params.session_id}: unfinished owned tasks remain: ${list}`),
          )
        }
        yield* stopOne(target)
        yield* sessions.setArchived({ sessionID: target, time: Date.now() })
        return {
          title: `team archive ${target}`,
          metadata: { sessionID: target, archived: true },
          output: `<team_archive session_id="${target}" archived="true" />`,
        }
      }

      if (member.time.archived === undefined)
        return yield* Effect.fail(new Error(`Session is not archived: ${params.session_id}`))
      const archivedAt = member.time.archived
      yield* sessions.setArchived({ sessionID: target, time: undefined })
      return {
        title: `team restore ${target}`,
        metadata: { sessionID: target, archived: false, archivedAt },
        output: `<team_restore session_id="${target}" archived="false" gap_ms="${Math.max(0, Date.now() - archivedAt)}" />`,
      }
    })

    const run = Effect.fn("TeamTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      const result =
        params.op === "status"
          ? yield* statusOp(params, ctx)
          : params.op === "wait"
            ? yield* waitOp(params, ctx)
          : params.op === "stop"
            ? yield* stopOp(params, ctx)
            : yield* targetOp(params, ctx)
      yield* TeamExperiment.record({
        type: "team.control",
        parentSessionID: ctx.sessionID,
        op: params.op,
        ...(params.session_id === undefined ? {} : { targetSessionID: params.session_id }),
        ...(params.all === undefined ? {} : { all: params.all }),
        ...(params.timeout_ms === undefined ? {} : { timeoutMs: params.timeout_ms }),
      })
      return result
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(
          Effect.orDie,
          Effect.map((result): Tool.ExecuteResult => result),
        ),
    }
  }),
)

function renderStop(results: readonly { id: string; ok: boolean; reason?: string }[]) {
  const stopped = results.filter((result) => result.ok).length
  const failed = results.length - stopped
  return {
    title: `team stop (${stopped} stopped)`,
    metadata: { stopped, failed },
    output: [
      `<team_stop stopped="${stopped}" failed="${failed}">`,
      ...results.map((result) =>
        result.ok ? `${result.id} stopped` : `${result.id} failed reason="${result.reason ?? "unknown"}"`,
      ),
      "</team_stop>",
    ].join("\n"),
  }
}

function describePart(part: SessionV1.Part): string {
  if (part.type === "tool") return `tool:${part.tool}`
  if (part.type === "text") return "text"
  if (part.type === "reasoning") return "reasoning"
  return part.type
}

function isMeaningfulPart(part: SessionV1.Part) {
  return part.type !== "step-start" && part.type !== "step-finish"
}

function partTime(part: SessionV1.Part): number | undefined {
  if (part.type === "text" || part.type === "reasoning") return part.time?.end ?? part.time?.start
  if (part.type === "tool") {
    if (part.state.status === "running") return part.state.time.start
    if (part.state.status === "completed" || part.state.status === "error") return part.state.time.end
    return undefined
  }
  if (part.type === "retry") return part.time.created
  return undefined
}

function messageTime(message: SessionV1.WithParts): number | undefined {
  const info = message.info
  if (info.role === "assistant") return info.time.completed ?? info.time.created
  return info.time.created
}

function tokenTotals(tokens: Session.Info["tokens"]) {
  if (!tokens) return { tokens: 0, cache: 0 }
  const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0)
  return {
    tokens: finite(tokens.input) + finite(tokens.output) + finite(tokens.reasoning),
    cache: finite(tokens.cache?.read) + finite(tokens.cache?.write),
  }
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

function subagentName(member: Session.Info): string | undefined {
  const metadata = member.metadata
  if (!metadata || typeof metadata !== "object" || !("subagent" in metadata)) return undefined
  const subagent = metadata.subagent
  if (!subagent || typeof subagent !== "object" || !("name" in subagent)) return undefined
  return typeof subagent.name === "string" ? subagent.name : undefined
}

function quote(value: string): string {
  return value.replace(/["\r\n]+/g, " ").trim()
}

const TOOL_SUMMARY_KEYS = ["command", "cmd", "filePath", "file_path", "path", "pattern", "query", "url", "description"]

function toolSummary(part: SessionV1.ToolPart): string | undefined {
  const state = part.state
  if (!("input" in state) || !state.input || typeof state.input !== "object") return undefined
  const input = state.input as Record<string, unknown>
  for (const key of TOOL_SUMMARY_KEYS) {
    const value = input[key]
    if (typeof value !== "string") continue
    const compact = value.replace(/\s+/g, " ").trim()
    if (!compact) continue
    return compact.length > 160 ? `${compact.slice(0, 157)}...` : compact
  }
  return undefined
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
