import { describe, expect } from "bun:test"
import { DateTime, Effect, Layer, Schema } from "effect"
import type { ToolResultValue } from "@opencode-ai/llm"
import { Database } from "@opencode-ai/core/database/database"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { EventV2 } from "@opencode-ai/core/event"
import { ModelV2 } from "@opencode-ai/core/model"
import { PermissionV2 } from "@opencode-ai/core/permission"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionV2 } from "@opencode-ai/core/session"
import { SessionExecution } from "@opencode-ai/core/session/execution"
import { SessionMessage } from "@opencode-ai/core/session/message"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { SessionMessageTable, SessionTable } from "@opencode-ai/core/session/sql"
import { SessionStore } from "@opencode-ai/core/session/store"
import { TeamTool } from "@opencode-ai/core/tool/team"
import { ToolRegistry } from "@opencode-ai/core/tool/registry"
import { ToolOutputStore } from "@opencode-ai/core/tool-output-store"
import { testEffect } from "./lib/effect"
import { executeTool, settleTool, toolIdentity } from "./lib/tool"

const root = SessionV2.ID.make("ses_team_root")
const child = SessionV2.ID.make("ses_team_child")
const sibling = SessionV2.ID.make("ses_team_sibling")
const grandchild = SessionV2.ID.make("ses_team_grandchild")
const orphan = SessionV2.ID.make("ses_team_orphan")

const assertions: PermissionV2.AssertInput[] = []
const pending: PermissionV2.Request[] = []
let deny = false

const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    assert: (input) =>
      Effect.sync(() => assertions.push(input)).pipe(
        Effect.andThen(deny ? Effect.fail(new PermissionV2.BlockedError({ rules: [] })) : Effect.void),
      ),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.sync(() => pending.slice()),
  }),
)

const active = new Set<SessionV2.ID>()
const interruptions: SessionV2.ID[] = []
const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.sync(() => new Set(active)),
    interrupt: (sessionID) =>
      Effect.sync(() => {
        interruptions.push(sessionID)
      }),
    resume: () => Effect.die("unused"),
    wake: () => Effect.die("unused"),
  }),
)

const projects = Layer.succeed(
  ProjectV2.Service,
  ProjectV2.Service.of({
    resolve: (directory) => Effect.succeed({ id: ProjectV2.ID.global, directory }),
    directories: () => Effect.succeed([]),
    commit: () => Effect.void,
  }),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      SessionProjector.node,
      SessionStore.node,
      SessionV2.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      TeamTool.node,
    ]),
    [
      [ProjectV2.node, projects],
      [PermissionV2.node, permission],
      [SessionExecution.node, execution],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
    ],
  ),
)

const setup = Effect.gen(function* () {
  assertions.length = 0
  interruptions.length = 0
  active.clear()
  pending.length = 0
  deny = false
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: ProjectV2.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  const rows = [
    { id: root, parent: undefined, title: "Lead", agent: undefined, input: 0, output: 0 },
    { id: child, parent: root, title: "first task (@general subagent)", agent: "general", input: 10, output: 20 },
    { id: sibling, parent: root, title: "second task", agent: "explore", input: 0, output: 0 },
    { id: grandchild, parent: child, title: "nested task", agent: "general", input: 0, output: 0 },
    { id: orphan, parent: undefined, title: "orphan", agent: undefined, input: 0, output: 0 },
  ]
  for (const row of rows)
    yield* db
      .insert(SessionTable)
      .values({
        id: row.id,
        project_id: ProjectV2.ID.global,
        parent_id: row.parent,
        slug: row.id,
        directory: "/project",
        title: row.title,
        version: "test",
        agent: row.agent,
        tokens_input: row.input,
        tokens_output: row.output,
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
})

const model = { id: ModelV2.ID.make("test-model"), providerID: ProviderV2.ID.make("test-provider") }
const encodeAssistant = Schema.encodeSync(SessionMessage.Assistant)

const insertMessage = (sessionID: SessionV2.ID, seq: number, message: SessionMessage.Assistant) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const { type, ...data } = encodeAssistant(message)
    yield* db
      .insert(SessionMessageTable)
      .values([
        {
          id: message.id,
          session_id: sessionID,
          type,
          seq,
          data,
          time_created: DateTime.toEpochMillis(message.time.created),
        },
      ])
      .run()
      .pipe(Effect.orDie)
  })

const assistant = (id: SessionMessage.ID, content: ReadonlyArray<SessionMessage.AssistantContent>) =>
  SessionMessage.Assistant.make({
    id,
    type: "assistant",
    agent: "general",
    model,
    content,
    time: { created: DateTime.makeUnsafe(1_000) },
  })

const call = (input: TeamTool.Input) => ({
  sessionID: root,
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-team", name: TeamTool.name, input },
})

const textOf = (result: ToolResultValue): string =>
  result.type === "text" && typeof result.value === "string" ? result.value : ""

describe("TeamTool", () => {
  it.effect("lists direct children with agent, title, state, and token totals", () =>
    Effect.gen(function* () {
      yield* setup
      active.add(child)
      const registry = yield* ToolRegistry.Service
      const settlement = yield* settleTool(registry, call({ op: "status" }))

      expect(settlement.output?.structured).toEqual({ members: 2, listed: 2, running: 1, waitingPermission: 0 })
      const output = textOf(settlement.result)
      expect(output).toContain('<team_status members="2" running="1" waiting_permission="0">')
      const childLine = output.split("\n").find((entry) => entry.startsWith(child))!
      expect(childLine).toContain("agent=general")
      expect(childLine).toContain('name="first task"')
      expect(childLine).toContain("state=running")
      expect(childLine).toContain("tokens=30")
      const siblingLine = output.split("\n").find((entry) => entry.startsWith(sibling))!
      expect(siblingLine).toContain("state=idle")
      expect(output).not.toContain(grandchild)
    }),
  )

  it.effect("adds a bounded detail block for a descendant session", () =>
    Effect.gen(function* () {
      yield* setup
      yield* insertMessage(
        grandchild,
        0,
        assistant(SessionMessage.ID.make("msg_team_detail_old"), [{ type: "text", id: "text-old", text: "old words" }]),
      )
      yield* insertMessage(
        grandchild,
        1,
        assistant(SessionMessage.ID.make("msg_team_detail"), [
          { type: "text", id: "text-new", text: "the last words" },
          {
            type: "tool",
            id: "tool-new",
            name: "bash",
            state: { status: "running", input: {}, structured: {}, content: [] },
            time: { created: DateTime.makeUnsafe(1_000) },
          },
        ]),
      )
      pending.push({
        id: PermissionV2.ID.make("per_team_detail"),
        sessionID: grandchild,
        action: "bash",
        resources: ["*"],
      })
      const registry = yield* ToolRegistry.Service
      const settlement = yield* settleTool(registry, call({ op: "status", session_id: grandchild }))
      const output = textOf(settlement.result)

      expect(output).toContain(`<team_member id="${grandchild}">`)
      expect(output).toContain("<last_text>the last words</last_text>")
      expect(output).toContain('<pending_permission id="per_team_detail" action="bash" resources="*" />')
      expect(output).toContain('<last_tool name="bash" state="running" />')
      expect(output).not.toContain("old words")
    }),
  )

  it.effect("stops one descendant after team permission", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const settlement = yield* settleTool(registry, call({ op: "stop", session_id: grandchild }))

      expect(settlement.output?.structured).toEqual({ stopped: 1, failed: 0 })
      expect(textOf(settlement.result)).toContain('<team_stop stopped="1" failed="0">')
      expect(textOf(settlement.result)).toContain(`${grandchild} stopped`)
      expect(interruptions).toEqual([grandchild])
      expect(assertions).toMatchObject([
        { sessionID: root, action: "team", resources: [grandchild], save: ["*"], metadata: { op: "stop" } },
      ])
    }),
  )

  it.effect("stops every descendant including nested sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const settlement = yield* settleTool(registry, call({ op: "stop", all: true }))

      expect(settlement.output?.structured).toEqual({ stopped: 3, failed: 0 })
      expect([...interruptions].sort()).toEqual([child, sibling, grandchild].sort())
      expect(assertions).toMatchObject([{ sessionID: root, action: "team", resources: [root] }])
    }),
  )

  it.effect("reports a non-descendant stop target without interrupting it", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const settlement = yield* settleTool(registry, call({ op: "stop", session_id: orphan }))

      expect(settlement.output?.structured).toEqual({ stopped: 0, failed: 1 })
      expect(textOf(settlement.result)).toContain(`${orphan} failed reason="not a descendant of this session"`)
      expect(interruptions).toEqual([])
    }),
  )

  it.effect("rejects a status detail session outside the caller subtree", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service

      expect(yield* executeTool(registry, call({ op: "status", session_id: orphan }))).toEqual({
        type: "error",
        value: "team status session_id must be a descendant of this session",
      })
    }),
  )

  it.effect("does not interrupt when team permission is denied", () =>
    Effect.gen(function* () {
      yield* setup
      deny = true
      const registry = yield* ToolRegistry.Service

      expect(yield* executeTool(registry, call({ op: "stop", session_id: child }))).toEqual({
        type: "error",
        value: "Permission denied: team",
      })
      expect(interruptions).toEqual([])
      expect(assertions).toMatchObject([{ action: "team", resources: [child] }])
    }),
  )

  it.effect("requires exactly one of session_id or all", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service

      expect(yield* executeTool(registry, call({ op: "stop" }))).toEqual({
        type: "error",
        value: "team stop requires session_id or all",
      })
      expect(yield* executeTool(registry, call({ op: "stop", session_id: child, all: true }))).toEqual({
        type: "error",
        value: "team stop accepts either session_id or all, not both",
      })
      expect(assertions).toEqual([])
    }),
  )
})
