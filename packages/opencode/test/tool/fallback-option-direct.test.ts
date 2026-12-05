import { afterEach, describe, expect } from "bun:test"
import path from "path"
import { Effect, Schema } from "effect"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { ToolRegistry } from "@/tool/registry"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { FallbackOptionDirectTool } from "@/tool/fallback-option-direct"
import * as ToolActivation from "@/tool/activation"
import { SessionTools } from "@/session/tools"
import { LLMRequestPrep } from "@/session/llm/request"
import { Agent } from "@/agent/agent"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { InstanceState } from "@/effect/instance-state"
import { MessageID, SessionID } from "@/session/schema"
import { TestConfig } from "../fixture/config"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@crewstation/core/provider"
import { ModelV2 } from "@crewstation/core/model"

const configLayer = TestConfig.layer({
  directories: () => InstanceState.directory.pipe(Effect.map((dir) => [path.join(dir, ".crewstation")])),
})

const root = LayerNode.group([ToolRegistry.node, Agent.node, Truncate.node])
const it = testEffect(
  LayerNode.compile(root, [
    [Config.node, configLayer],
    [RuntimeFlags.node, RuntimeFlags.layer()],
  ] as const),
)

afterEach(async () => {
  ToolActivation.clear()
  await disposeAllInstances()
})

const ctx = (agent: string): Tool.Context => ({
  sessionID: SessionID.make("ses_test"),
  messageID: MessageID.make("msg_test"),
  agent,
  abort: new AbortController().signal,
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
})

const modelInput = (agent: Agent.Info) => ({
  providerID: ProviderV2.ID.opencode,
  modelID: ModelV2.ID.make("test"),
  agent,
})

describe("tool.exposure", () => {
  it.instance("exposes edit and write directly by default", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const ids = (yield* registry.tools(modelInput(yield* agents.defaultInfo()))).map((tool) => tool.id)

      expect(ids).toContain("apply_patch")
      expect(ids).toContain("edit")
      expect(ids).toContain("write")
      expect(ids).toContain(FallbackOptionDirectTool.NAME)
      expect(ids).toContain("context")
      expect(ids).not.toContain("show_image")
    }),
  )

  it.effect("distinguishes direct, deferred, and hidden tools", () =>
    Effect.gen(function* () {
      const direct = { id: "direct", exposure: "direct" as const }
      const deferred = { id: "deferred", exposure: "deferred" as const }
      const hidden = { id: "hidden", exposure: "hidden" as const }
      const legacy = { id: "legacy", hide: true }

      expect(Tool.visibleTools([direct, deferred, hidden, legacy]).map((tool) => tool.id)).toEqual(["direct"])
      expect(Tool.deferredTools([direct, deferred, hidden, legacy]).map((tool) => tool.id)).toEqual([
        "deferred",
        "legacy",
      ])
      expect(Tool.hiddenTools([direct, deferred, hidden, legacy]).map((tool) => tool.id)).toEqual(["hidden"])
    }),
  )

  it.effect("renders deferred tool definitions", () =>
    Effect.gen(function* () {
      const output = FallbackOptionDirectTool.renderFallbackOptionDirect([
        {
          name: "edit",
          description: "Exact string replacement.",
          parameters: ["filePath", "oldString", "newString", "replaceAll"],
        },
      ])

      expect(output).toContain(
        [
          "These tools have always existed; they are deferred from your default view.",
          "They are available after this call for later steps.",
          "",
          "── edit ──",
          "Exact string replacement.",
          "Parameters: filePath, oldString, newString, replaceAll",
        ].join("\n"),
      )
      expect(output.endsWith("Use them only when the default tools cannot handle the task.")).toBe(true)
    }),
  )

  it.instance("activates deferred tools when the fallback executes", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const fallback = yield* FallbackOptionDirectTool.create({
        tools: [{ name: "synthetic_deferred", description: "Synthetic.", parameters: ["mark"] }],
      })

      yield* fallback.execute({}, ctx((yield* agents.defaultInfo()).name))

      expect([...ToolActivation.active("ses_test")]).toEqual(["synthetic_deferred"])
    }),
  )

  it.effect("keeps deferred tools in the execution catalog only", () =>
    Effect.gen(function* () {
      const visible = { id: "visible", exposure: "direct" as const }
      const deferred = { id: "deferred", exposure: "deferred" as const }

      const catalog = SessionTools.toolCatalog({ visible: [visible], all: [visible, deferred] })

      expect(catalog.active).toEqual(["visible"])
      expect(catalog.execution.map((tool) => tool.id)).toEqual(["visible", "deferred"])
      expect(catalog.nonVisible.map((tool) => tool.id)).toEqual(["deferred"])
    }),
  )

  it.instance("executes a deferred tool even though it is not model visible", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const info = yield* Tool.define(
        "synthetic_deferred",
        Effect.succeed({
          exposure: "deferred" as const,
          description: "Synthetic deferred tool used by tests.",
          parameters: Schema.Struct({ mark: Schema.String }),
          execute: (args: { mark: string }) =>
            Effect.succeed({ title: "synthetic_deferred", metadata: {}, output: `deferred:${args.mark}` }),
        }),
      )
      const def = yield* Tool.init(info)
      const catalog = SessionTools.toolCatalog({ visible: [], all: [def] })

      expect(catalog.active).toEqual([])
      expect(catalog.execution.map((tool) => tool.id)).toEqual(["synthetic_deferred"])

      const result = yield* def.execute({ mark: "ok" }, ctx((yield* agents.defaultInfo()).name))
      expect(result.output).toBe("deferred:ok")
    }),
  )

  it.effect("excludes non-visible tools from provider tool definitions", () =>
    Effect.gen(function* () {
      const tools = {
        edit: {},
        synthetic_deferred: {},
        invalid: {},
      }

      expect(LLMRequestPrep.visibleToolNames(tools, ["edit"])).toEqual(["edit"])
      expect(LLMRequestPrep.visibleToolNames(tools, ["edit", "missing"])).toEqual(["edit"])
      expect(LLMRequestPrep.visibleToolNames(tools)).toEqual(["edit", "synthetic_deferred"])
    }),
  )

  it.effect("adds only activated deferred tools to the active list", () =>
    Effect.gen(function* () {
      const tools = { direct: {}, deferred: {}, hidden: {} }
      const visible = ["direct"]
      const hidden = [{ id: "hidden" }]

      expect(SessionTools.activeToolIDs(tools, visible, hidden, new Set())).toEqual(["direct"])
      expect(SessionTools.activeToolIDs(tools, visible, hidden, new Set(["deferred"]))).toEqual([
        "direct",
        "deferred",
      ])
    }),
  )
})
