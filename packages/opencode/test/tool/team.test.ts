import { afterEach, describe, expect } from "bun:test"
import { SessionV1 } from "@crewstation/core/v1/session"
import { Database } from "@crewstation/core/database/database"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { SessionProjector } from "@crewstation/core/session/projector"
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { Agent } from "../../src/agent/agent"
import { BackgroundJob } from "@/background/job"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Config } from "@/config/config"
import { CrossSpawnSpawner } from "@crewstation/core/cross-spawn-spawner"
import { Ripgrep } from "@crewstation/core/ripgrep"
import { Session } from "@/session/session"
import { Mailbox } from "@/session/mailbox"
import type { SessionPrompt } from "../../src/session/prompt"
import { MessageID, PartID } from "../../src/session/schema"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { Permission } from "@/permission"
import { Provider } from "@/provider/provider"

import { DispatchTool } from "../../src/tool/dispatch"
import { TeamTool } from "../../src/tool/team"
import { TeamTaskTool } from "../../src/tool/team_task"
import { TeamTask } from "../../src/session/team-task"
import type { TaskPromptOps } from "../../src/tool/task"
import { Truncate } from "@/tool/truncate"
import { ToolRegistry } from "@/tool/registry"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { disposeAllInstances } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"
import { ProviderV2 } from "@crewstation/core/provider"
import { ModelV2 } from "@crewstation/core/model"

afterEach(async () => {
  await disposeAllInstances()
})

const ref = {
  providerID: ProviderV2.ID.make("test"),
  modelID: ModelV2.ID.make("test-model"),
}

const layer = (flags: Partial<RuntimeFlags.Info> = {}) =>
  LayerNode.compile(
    LayerNode.group([
      Agent.node,
      BackgroundJob.node,
      EventV2Bridge.node,
      Config.node,
      CrossSpawnSpawner.node,
      Session.node,
      SessionProjector.node,
      SessionRunState.node,
      SessionStatus.node,
      Mailbox.node,
      TeamTask.node,
      Permission.node,
      Truncate.node,
      ToolRegistry.node,
      Database.node,
      RuntimeFlags.node,
      Ripgrep.node,
      Provider.node,
    ]),
    [[RuntimeFlags.node, RuntimeFlags.layer(flags)]],
  )

const it = testEffect(layer({ experimentalAgentTeams: true }))

const seed = Effect.fn("TeamToolTest.seed")(function* (title = "Lead") {
  const session = yield* Session.Service
  const chat = yield* session.create({ title })
  const user = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID: chat.id,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
  })
  const assistant: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    parentID: user.id,
    sessionID: chat.id,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
  }
  yield* session.updateMessage(assistant)
  return { chat, assistant }
})

function reply(input: SessionPrompt.PromptInput, text: string): SessionV1.WithParts {
  const id = MessageID.ascending()
  return {
    info: {
      id,
      role: "assistant",
      parentID: input.messageID ?? MessageID.ascending(),
      sessionID: input.sessionID,
      mode: input.agent ?? "general",
      agent: input.agent ?? "general",
      cost: 0,
      path: { cwd: "/tmp", root: "/tmp" },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      modelID: input.model?.modelID ?? ref.modelID,
      providerID: input.model?.providerID ?? ref.providerID,
      time: { created: Date.now() },
      finish: "stop",
    },
    parts: [{ id: PartID.ascending(), messageID: id, sessionID: input.sessionID, type: "text", text }],
  }
}

function stubOps(): TaskPromptOps {
  return {
    cancel: () => Effect.void,
    resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
    enqueue: () => Effect.void,
    prompt: (input) => Effect.succeed(reply(input, "done")),
  }
}

function context(input: {
  chat: Session.Info
  assistant: SessionV1.Assistant
  ask?: () => Effect.Effect<void>
}) {
  return {
    sessionID: input.chat.id,
    messageID: input.assistant.id,
    agent: "build",
    abort: new AbortController().signal,
    extra: { promptOps: stubOps() },
    messages: [],
    metadata: () => Effect.void,
    ask: input.ask ?? (() => Effect.void),
  }
}

const tasks = [
  { agent: "general", description: "first task", prompt: "do first" },
  { agent: "general", description: "second task", prompt: "do second" },
  { agent: "general", description: "third task", prompt: "do third" },
]

function appendUserMessage(sessionID: Session.Info["id"]) {
  return Effect.gen(function* () {
    const sessions = yield* Session.Service
    const id = MessageID.ascending()
    yield* sessions.updateMessage({
      id,
      role: "user",
      sessionID,
      agent: "general",
      model: ref,
      time: { created: Date.now() },
    })
    return id
  })
}

describe("tool.team", () => {
  it.instance("status lists dispatched members with state, activity, quiet and tokens", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      yield* dispatchDef.execute({ tasks }, context({ chat, assistant }))

      const kids = yield* sessions.children(chat.id)
      const target = kids[0]!
      const messageID = yield* appendUserMessage(target.id)
      const createdAt = Date.now() - 30_000
      yield* sessions.updatePart({
        id: PartID.ascending(),
        sessionID: target.id,
        messageID,
        type: "text",
        text: "working on it",
        time: { start: createdAt, end: createdAt },
      })
      yield* sessions.updatePart({
        id: PartID.ascending(),
        sessionID: target.id,
        messageID,
        type: "step-finish",
        reason: "stop",
        cost: 0.01,
        tokens: { input: 10, output: 20, reasoning: 0, cache: { read: 5, write: 0 } },
      })

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "status", all: true }, context({ chat, assistant }))

      expect(result.output).toContain(`<team_status members="3"`)
      const line = result.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(line).toContain("agent=general")
      expect(line).toContain('name="first task"')
      expect(line).toContain("state=completed")
      expect(line).toContain("activity=text")
      expect(line).toMatch(/quiet=\d+[smh]/)
      expect(line).toContain("tokens=30")
      expect(line).toContain("cache_tokens=5")
      expect(line).toMatch(/elapsed=\d+[smh]/)
      const activeOnly = yield* def.execute({ op: "status" }, context({ chat, assistant }))
      expect(activeOnly.output).toContain('<team_status members="0" hidden="3"')
    }),
  )

  it.instance("status gives running members a starting heartbeat when no activity parts exist", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      const gatedOps: TaskPromptOps = {
        cancel: () => Effect.void,
        resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
        enqueue: () => Effect.void,
        prompt: () => Effect.never,
      }
      yield* dispatchDef.execute(
        { tasks: [tasks[0]!], mode: "background" },
        { ...context({ chat, assistant }), extra: { promptOps: gatedOps } },
      )
      const target = (yield* sessions.children(chat.id))[0]!
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const job = yield* jobs.get(target.id)
          return job?.status === "running" ? true : undefined
        }),
        "member job never started",
      )

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "status" }, context({ chat, assistant }))
      const line = result.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(line).toContain("state=running")
      expect(line).toContain("activity=starting")
      expect(line).toMatch(/quiet=\d+[smh]/)
      yield* def.execute({ op: "stop", all: true }, context({ chat, assistant }))
    }),
  )

  it.instance("status does not ask for permission", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute(
        { op: "status" },
        context({ chat, assistant, ask: () => Effect.die(new Error("status must not ask")) }),
      )
      expect(result.output).toContain("<team_status")
    }),
  )

  it.instance("status reports members waiting on a permission ask", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const permissions = yield* Permission.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      yield* dispatchDef.execute({ tasks }, context({ chat, assistant }))

      const target = (yield* sessions.children(chat.id))[0]!
      const fiber = yield* permissions
        .ask({
          sessionID: target.id,
          permission: "external_directory",
          patterns: ["/tmp/*"],
          metadata: {},
          always: ["*"],
          ruleset: [],
        })
        .pipe(Effect.forkChild)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const pending = yield* permissions.list()
          return pending.some((request) => request.sessionID === target.id) ? true : undefined
        }),
        "permission ask was not registered",
      )

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "status", all: true }, context({ chat, assistant }))

      expect(result.output).toContain('waiting_permission="1"')
      const line = result.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(line).toContain("waiting_permission=1")

      yield* Fiber.interrupt(fiber)
    }),
  )

  it.instance("status adds a detail block for a descendant session", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      yield* dispatchDef.execute({ tasks: [tasks[0]!] }, context({ chat, assistant }))

      const target = (yield* sessions.children(chat.id))[0]!
      const messageID = yield* appendUserMessage(target.id)
      yield* sessions.updatePart({
        id: PartID.ascending(),
        sessionID: target.id,
        messageID,
        type: "text",
        text: "the last words",
      })
      yield* sessions.updatePart({
        id: PartID.ascending(),
        sessionID: target.id,
        messageID,
        type: "tool",
        callID: "call_1",
        tool: "bash",
        state: { status: "running", input: { command: "gradle :app:assembleDebug --console=plain" }, time: { start: Date.now() } },
      })

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute(
        { op: "status", session_id: target.id, all: true },
        context({ chat, assistant }),
      )

      expect(result.output).toContain(`<team_member id="${target.id}">`)
      expect(result.output).toContain("<last_text>the last words</last_text>")
      expect(result.output).toContain(
        '<last_tool name="bash" state="running" input="gradle :app:assembleDebug --console=plain" />',
      )
      const line = result.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(line).toContain("activity=tool:bash")
      expect(line).toContain('tool_input="gradle :app:assembleDebug --console=plain"')
    }),
  )

  it.instance("status rejects a session_id outside the caller subtree", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const orphan = yield* sessions.create({ title: "orphan" })
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const exit = yield* def.execute({ op: "status", session_id: orphan.id }, context({ chat, assistant })).pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  )

  it.instance("status truncates output beyond the byte cap", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      for (let index = 0; index < 6; index++) {
        yield* sessions.create({ parentID: chat.id, title: "n".repeat(600) })
      }
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "status", all: true }, context({ chat, assistant }))

      expect(Buffer.byteLength(result.output, "utf8")).toBeLessThanOrEqual(2048)
      expect(result.output.endsWith("<!-- truncated -->")).toBe(true)
    }),
  )

  it.instance("wait times out for a running member and returns after it completes", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const gate = yield* Deferred.make<void>()
      const gatedOps: TaskPromptOps = {
        ...stubOps(),
        prompt: (input) => Deferred.await(gate).pipe(Effect.as(reply(input, "member finished"))),
      }
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      yield* dispatchDef.execute(
        { tasks: [tasks[0]!], mode: "background" },
        { ...context({ chat, assistant }), extra: { promptOps: gatedOps } },
      )
      const target = (yield* sessions.children(chat.id))[0]!
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const job = yield* jobs.get(target.id)
          return job?.status === "running" ? true : undefined
        }),
        "member job never started",
      )

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const timedOut = yield* def.execute({ op: "wait", timeout_ms: 20 }, context({ chat, assistant }))
      expect(timedOut.output).toContain('<team_wait state="timeout" waited="1" settled="0" running="1"')
      const runningLine = timedOut.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(runningLine).toContain("state=running")

      yield* Deferred.succeed(gate, undefined)
      const completed = yield* def.execute(
        { op: "wait", session_id: target.id, timeout_ms: 2000 },
        context({ chat, assistant }),
      )
      expect(completed.output).toContain('<team_wait state="completed" waited="1" settled="1" running="0"')
      const completedLine = completed.output.split("\n").find((entry) => entry.startsWith(target.id))!
      expect(completedLine).toContain("state=completed")
      expect(completed.output).toContain(`<team_member id="${target.id}">`)
    }),
  )

  it.instance("wait returns immediately when there are no active members and does not ask", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute(
        { op: "wait", timeout_ms: 5000 },
        context({ chat, assistant, ask: () => Effect.die(new Error("wait must not ask")) }),
      )
      expect(result.output).toContain('<team_wait state="idle" waited="0" settled="0" running="0"')
    }),
  )

  it.instance("wait rejects non-descendant targets and invalid timeouts", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const orphan = yield* sessions.create({ title: "orphan" })
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const outside = yield* def
        .execute({ op: "wait", session_id: orphan.id }, context({ chat, assistant }))
        .pipe(Effect.exit)
      expect(Exit.isFailure(outside)).toBe(true)
      const invalid = yield* def.execute({ op: "wait", timeout_ms: -1 }, context({ chat, assistant })).pipe(Effect.exit)
      expect(Exit.isFailure(invalid)).toBe(true)
    }),
  )

  it.instance("stop cancels a single running member job", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      const gatedOps: TaskPromptOps = {
        cancel: () => Effect.void,
        resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
        enqueue: () => Effect.void,
        prompt: () => Effect.never,
      }

      yield* dispatchDef.execute(
        { tasks: [tasks[0]!], mode: "background" },
        { ...context({ chat, assistant }), extra: { promptOps: gatedOps } },
      )
      const target = (yield* sessions.children(chat.id))[0]!
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const job = yield* jobs.get(target.id)
          return job?.status === "running" ? true : undefined
        }),
        "member job never started",
      )

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "stop", session_id: target.id }, context({ chat, assistant }))

      expect(result.output).toContain('<team_stop stopped="1" failed="0">')
      expect(result.output).toContain(`${target.id} stopped`)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const job = yield* jobs.get(target.id)
          return job?.status === "cancelled" ? true : undefined
        }),
        "member job was not cancelled",
      )
    }),
  )

  it.instance("stop all cancels every descendant", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      const gatedOps: TaskPromptOps = {
        cancel: () => Effect.void,
        resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
        enqueue: () => Effect.void,
        prompt: () => Effect.never,
      }

      yield* dispatchDef.execute(
        { tasks: tasks.slice(0, 2), mode: "background" },
        { ...context({ chat, assistant }), extra: { promptOps: gatedOps } },
      )
      const kids = yield* sessions.children(chat.id)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const running = yield* Effect.forEach(kids, (kid) => jobs.get(kid.id))
          return running.every((job) => job?.status === "running") ? true : undefined
        }),
        "member jobs never started",
      )

      const tool = yield* TeamTool
      const def = yield* tool.init()
      const result = yield* def.execute({ op: "stop", all: true }, context({ chat, assistant }))

      expect(result.output).toContain('<team_stop stopped="2" failed="0">')
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const running = yield* Effect.forEach(kids, (kid) => jobs.get(kid.id))
          return running.every((job) => job?.status === "cancelled") ? true : undefined
        }),
        "member jobs were not all cancelled",
      )
    }),
  )

  it.instance("stop rejects a target that is not a descendant", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const orphan = yield* sessions.create({ title: "orphan" })
      const tool = yield* TeamTool
      const def = yield* tool.init()

      const result = yield* def.execute({ op: "stop", session_id: orphan.id }, context({ chat, assistant }))

      expect(result.output).toContain('<team_stop stopped="0" failed="1">')
      expect(result.output).toContain(`${orphan.id} failed reason="not a descendant of this session"`)
    }),
  )

  it.instance("stop requires exactly one of session_id or all", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TeamTool
      const def = yield* tool.init()

      const neither = yield* def.execute({ op: "stop" }, context({ chat, assistant })).pipe(Effect.exit)
      expect(Exit.isFailure(neither)).toBe(true)

      const both = yield* def
        .execute({ op: "stop", session_id: "ses_x", all: true }, context({ chat, assistant }))
        .pipe(Effect.exit)
      expect(Exit.isFailure(both)).toBe(true)
    }),
  )

  it.instance("archive blocks on unfinished owned tasks, hides the member, and restore reactivates it", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const teamTasks = yield* TeamTask.Service
      const { chat, assistant } = yield* seed()
      const dispatch = yield* DispatchTool
      const dispatchDef = yield* dispatch.init()
      yield* dispatchDef.execute({ tasks }, context({ chat, assistant }))

      const target = (yield* sessions.children(chat.id))[0]!
      const tool = yield* TeamTool
      const def = yield* tool.init()
      const ctx = context({ chat, assistant })
      const task = yield* teamTasks.create({ sessionID: chat.id, subject: "owned work", owner: target.id })

      const blocked = yield* def.execute({ op: "archive", session_id: target.id }, ctx).pipe(Effect.exit)
      expect(Exit.isFailure(blocked)).toBe(true)

      yield* teamTasks.update({ sessionID: chat.id, taskID: task.id, status: "completed" })
      const archived = yield* def.execute({ op: "archive", session_id: target.id }, ctx)
      expect(archived.output).toContain(`session_id="${target.id}" archived="true"`)

      const hidden = yield* def.execute({ op: "status", all: true }, ctx)
      expect(hidden.output).toContain('<team_status members="2"')
      expect(hidden.output).not.toContain(target.id)

      const restored = yield* def.execute({ op: "restore", session_id: target.id }, ctx)
      expect(restored.output).toContain(`session_id="${target.id}" archived="false"`)
      const visible = yield* def.execute({ op: "status", all: true }, ctx)
      expect(visible.output).toContain('<team_status members="3"')
      expect(visible.output).toContain(target.id)
    }),
  )

  it.instance("team_task tool creates, updates, and lists tasks", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const owner = yield* sessions.create({ parentID: chat.id, title: "worker-a (@general subagent)", agent: "general" })
      const tool = yield* TeamTaskTool
      const def = yield* tool.init()
      const ctx = context({ chat, assistant })

      const created = yield* def.execute({ action: "create", subject: "board item", owner: "worker-a" }, ctx)
      const id = created.output.match(/id="([^"]+)"/)?.[1]
      expect(id).toBeDefined()
      if (!id) throw new Error("missing task id")
      expect(created.output).toContain(`status="pending" version="1" owner="${owner.id}"`)

      const unknownOwner = yield* def
        .execute({ action: "create", subject: "bad owner", owner: "implementer" }, ctx)
        .pipe(Effect.exit)
      expect(Exit.isFailure(unknownOwner)).toBe(true)

      const updated = yield* def.execute(
        { action: "update", task_id: id, status: "in_progress", version: 1 },
        ctx,
      )
      expect(updated.output).toContain('status="in_progress" version="2"')

      const listed = yield* def.execute({ action: "list" }, ctx)
      expect(listed.output).toContain('<team_tasks count="1">')
      const fetched = yield* def.execute({ action: "get", task_id: id }, ctx)
      expect(fetched.output).toContain("subject: board item")
    }),
  )
})
