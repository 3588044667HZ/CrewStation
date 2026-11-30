import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Database } from "@opencode-ai/core/database/database"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { EventV2 } from "@opencode-ai/core/event"
import { PermissionV2 } from "@opencode-ai/core/permission"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionV2 } from "@opencode-ai/core/session"
import { Blackboard } from "@opencode-ai/core/session/blackboard"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { SessionStore } from "@opencode-ai/core/session/store"
import { BlackboardTool } from "@opencode-ai/core/tool/blackboard"
import { ToolRegistry } from "@opencode-ai/core/tool/registry"
import { ToolOutputStore } from "@opencode-ai/core/tool-output-store"
import { testEffect } from "./lib/effect"
import { executeTool, settleTool, toolDefinitions, toolIdentity } from "./lib/tool"

const sessionID = SessionV2.ID.make("ses_blackboard_tool_test")
const childID = SessionV2.ID.make("ses_blackboard_tool_child")
const assertions: PermissionV2.AssertInput[] = []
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
    list: () => Effect.die("unused"),
  }),
)
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      SessionStore.node,
      Blackboard.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      BlackboardTool.node,
    ]),
    [
      [PermissionV2.node, permission],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
    ],
  ),
)

const setup = Effect.gen(function* () {
  assertions.length = 0
  deny = false
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: ProjectV2.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values([
      {
        id: sessionID,
        project_id: ProjectV2.ID.global,
        slug: "blackboard-root",
        directory: "/project",
        title: "root",
        version: "test",
      },
      {
        id: childID,
        parent_id: sessionID,
        project_id: ProjectV2.ID.global,
        slug: "blackboard-child",
        directory: "/project",
        title: "child",
        version: "test",
      },
    ])
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

type Input = typeof BlackboardTool.Input.Type

const call = (input: Input, id = "call-blackboard") => ({
  sessionID: childID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: BlackboardTool.name, input },
})

describe("BlackboardTool", () => {
  it.effect("registers and supports put, get, list, append, and delete on the root session", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const board = yield* Blackboard.Service

      expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).toEqual([BlackboardTool.name])

      const put = yield* settleTool(registry, call({ op: "put", key: "plan", value: "hello" }))
      expect(put.result).toEqual({ type: "text", value: JSON.stringify({ op: "put", key: "plan", version: 1 }) })
      expect(put.output?.structured).toEqual({ op: "put", key: "plan", version: 1 })
      expect(yield* board.get({ sessionID, key: "plan" })).toMatchObject({
        rootSessionID: sessionID,
        key: "plan",
        value: "hello",
        authorSessionID: childID,
        authorAgent: toolIdentity.agent,
        version: 1,
      })

      const get = yield* settleTool(registry, call({ op: "get", key: "plan" }, "call-get"))
      expect(get.output?.structured).toMatchObject({
        op: "get",
        key: "plan",
        found: true,
        entry: {
          rootSessionID: sessionID,
          key: "plan",
          value: "hello",
          authorSessionID: childID,
          authorAgent: toolIdentity.agent,
          version: 1,
        },
      })

      const missing = yield* settleTool(registry, call({ op: "get", key: "missing" }, "call-missing"))
      expect(missing.output?.structured).toEqual({ op: "get", key: "missing", found: false })

      const appended = yield* settleTool(
        registry,
        call({ op: "put", key: "plan", value: "more", mode: "append", if_version: 1 }, "call-append"),
      )
      expect(appended.output?.structured).toEqual({ op: "put", key: "plan", version: 2 })
      expect(yield* board.get({ sessionID, key: "plan" })).toMatchObject({
        value: "hello\n\n---\n[build]\nmore",
        version: 2,
      })

      const list = yield* settleTool(registry, call({ op: "list" }, "call-list"))
      expect(list.output?.structured).toMatchObject({
        op: "list",
        entries: [{ key: "plan", value: "hello\n\n---\n[build]\nmore", version: 2 }],
      })

      const deleted = yield* settleTool(registry, call({ op: "delete", key: "plan" }, "call-delete"))
      expect(deleted.output?.structured).toEqual({ op: "delete", key: "plan", deleted: true })
      expect(yield* board.get({ sessionID, key: "plan" })).toBeUndefined()

      expect(assertions).toHaveLength(6)
      expect(assertions).toMatchObject(
        Array.from({ length: 6 }, () => ({ sessionID: childID, action: "blackboard", resources: ["*"], save: ["*"] })),
      )
    }),
  )

  it.effect("does not mutate the blackboard when permission is denied", () =>
    Effect.gen(function* () {
      yield* setup
      deny = true
      const registry = yield* ToolRegistry.Service
      const board = yield* Blackboard.Service

      expect(yield* executeTool(registry, call({ op: "put", key: "denied", value: "value" }))).toEqual({
        type: "error",
        value: "Permission denied: blackboard",
      })
      expect(yield* board.get({ sessionID, key: "denied" })).toBeUndefined()
      expect(assertions).toMatchObject([{ sessionID: childID, action: "blackboard", resources: ["*"], save: ["*"] }])
    }),
  )

  it.effect("reports missing keys and values as tool failures", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service

      expect(yield* executeTool(registry, call({ op: "put", value: "value" }, "call-no-key"))).toEqual({
        type: "error",
        value: "blackboard put requires a key",
      })
      expect(yield* executeTool(registry, call({ op: "put", key: "key" }, "call-no-value"))).toEqual({
        type: "error",
        value: "blackboard put requires a value",
      })
      expect(yield* executeTool(registry, call({ op: "get" }, "call-get-no-key"))).toEqual({
        type: "error",
        value: "blackboard get requires a key",
      })
      expect(yield* executeTool(registry, call({ op: "delete" }, "call-delete-no-key"))).toEqual({
        type: "error",
        value: "blackboard delete requires a key",
      })
    }),
  )
})
