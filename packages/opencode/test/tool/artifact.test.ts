import { afterEach, describe, expect } from "bun:test"
import { Database } from "@crewstation/core/database/database"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { SessionProjector } from "@crewstation/core/session/projector"
import { SessionV1 } from "@crewstation/core/v1/session"
import { Effect, Exit } from "effect"
import { BackgroundJob } from "@/background/job"
import { Agent } from "@/agent/agent"
import { Config } from "@/config/config"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Permission } from "@/permission"
import { Provider } from "@/provider/provider"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { Session } from "@/session/session"
import { MessageID } from "@/session/schema"
import { TeamArtifact } from "@/session/team-artifact"
import { ArtifactTool } from "@/tool/artifact"
import { Truncate } from "@/tool/truncate"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { CrossSpawnSpawner } from "@crewstation/core/cross-spawn-spawner"
import { Ripgrep } from "@crewstation/core/ripgrep"
import { ProviderV2 } from "@crewstation/core/provider"
import { ModelV2 } from "@crewstation/core/model"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const layer = LayerNode.compile(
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
    Permission.node,
    Provider.node,
    TeamArtifact.node,
    Database.node,
    RuntimeFlags.node,
    Ripgrep.node,
    Truncate.node,
  ]),
)

const it = testEffect(layer)

const seed = Effect.fn("ArtifactToolTest.seed")(function* () {
  const sessions = yield* Session.Service
  const root = yield* sessions.create({ title: "root" })
  const child = yield* sessions.create({ parentID: root.id, title: "child" })
  const assistant = yield* sessions.updateMessage({
    id: MessageID.ascending(),
    parentID: MessageID.ascending(),
    role: "assistant",
    sessionID: root.id,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ModelV2.ID.make("test-model"),
    providerID: ProviderV2.ID.make("test"),
    time: { created: Date.now() },
  } satisfies SessionV1.Assistant)
  return { root, child, assistant }
})

function context(input: { sessionID: Session.Info["id"]; messageID: SessionV1.Assistant["id"] }) {
  return {
    sessionID: input.sessionID,
    messageID: input.messageID,
    agent: "build",
    abort: new AbortController().signal,
    extra: {},
    messages: [],
    metadata: () => Effect.void,
    ask: () => Effect.void,
  }
}

describe("tool.artifact", () => {
  it.instance("creates, publishes, reads versions, and rejects non-author writes", () =>
    Effect.gen(function* () {
      const tool = yield* ArtifactTool
      const def = yield* tool.init()
      const { root, child, assistant } = yield* seed()
      const rootCtx = context({ sessionID: root.id, messageID: assistant.id })
      const childCtx = context({ sessionID: child.id, messageID: assistant.id })

      const created = yield* def.execute({ action: "create", title: "report", content: "v1" }, rootCtx)
      const id = created.output.match(/id="([^"]+)"/)?.[1]
      expect(id).toBeDefined()
      if (!id) throw new Error("missing artifact id")
      expect(created.output).toContain('current_version="1"')
      expect(created.output).toContain('retracted="false"')

      const denied = yield* def
        .execute({ action: "publish", artifact_id: id, content: "hack" }, childCtx)
        .pipe(Effect.exit)
      expect(Exit.isFailure(denied)).toBe(true)

      const published = yield* def.execute({ action: "publish", artifact_id: id, content: "v2" }, rootCtx)
      expect(published.output).toContain('current_version="2"')

      const old = yield* def.execute({ action: "get", artifact_id: id, version: 1 }, childCtx)
      expect(old.output).toContain("<content>v1</content>")
      const current = yield* def.execute({ action: "get", artifact_id: id }, childCtx)
      expect(current.output).toContain("<content>v2</content>")

      const versions = yield* def.execute({ action: "versions", artifact_id: id }, childCtx)
      expect(versions.output).toContain('<artifact_versions artifact_id="' + id + '" count="2">')

      const derived = yield* def.execute(
        { action: "create", title: "derived", content: "based on v1", derived_from: [{ artifact_id: id, version: 1 }] },
        childCtx,
      )
      expect(derived.output).toContain(`derived_from="${id}@1"`)
      expect(derived.output).toContain(`author_session_id="${child.id}"`)

      const listed = yield* def.execute({ action: "list" }, rootCtx)
      expect(listed.output).toContain('<artifacts count="2">')

      const retractDenied = yield* def.execute({ action: "retract", artifact_id: id }, childCtx).pipe(Effect.exit)
      expect(Exit.isFailure(retractDenied)).toBe(true)
      const retracted = yield* def.execute({ action: "retract", artifact_id: id, reason: "old" }, rootCtx)
      expect(retracted.output).toContain('retracted="true"')
      expect(retracted.output).toContain('retracted_reason="old"')
    }),
  )
})
