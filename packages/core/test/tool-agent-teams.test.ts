import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { SessionEvent } from "@opencode-ai/schema/session-event"
import { Database } from "@opencode-ai/core/database/database"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { EventV2 } from "@opencode-ai/core/event"
import { PermissionV2 } from "@opencode-ai/core/permission"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionV2 } from "@opencode-ai/core/session"
import { SessionExecution } from "@opencode-ai/core/session/execution"
import { Mailbox } from "@opencode-ai/core/session/mailbox"
import { AgentMessageTable, SessionTable } from "@opencode-ai/core/session/sql"
import { SessionStore } from "@opencode-ai/core/session/store"
import { AgentInboxTool } from "@opencode-ai/core/tool/agent-inbox"
import { AgentSendTool } from "@opencode-ai/core/tool/agent-send"
import { ToolRegistry } from "@opencode-ai/core/tool/registry"
import { ToolOutputStore } from "@opencode-ai/core/tool-output-store"
import { testEffect } from "./lib/effect"
import { executeTool, settleTool, toolDefinitions, toolIdentity } from "./lib/tool"

const rootID = SessionV2.ID.make("ses_agent_tools_root")
const childID = SessionV2.ID.make("ses_agent_tools_child")
const grandchildID = SessionV2.ID.make("ses_agent_tools_grandchild")
const peerID = SessionV2.ID.make("ses_agent_tools_peer")
const outsideID = SessionV2.ID.make("ses_agent_tools_outside")

const assertions: PermissionV2.AssertInput[] = []
let deny = false
const wakeCalls: SessionV2.ID[] = []
const activeSessions = new Set<SessionV2.ID>()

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

const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.sync(() => new Set(activeSessions)),
    resume: () => Effect.void,
    wake: (sessionID) =>
      Effect.sync(() => {
        wakeCalls.push(sessionID)
      }),
    interrupt: () => Effect.void,
  }),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      SessionStore.node,
      Mailbox.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      AgentInboxTool.node,
      AgentSendTool.node,
    ]),
    [
      [PermissionV2.node, permission],
      [SessionExecution.node, execution],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
    ],
  ),
)

const itQueued = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      SessionStore.node,
      Mailbox.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      AgentInboxTool.node,
      AgentSendTool.node,
    ]),
    [
      [PermissionV2.node, permission],
      [SessionExecution.node, execution],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
      [AgentSendTool.node, AgentSendTool.nodeWith({ wakeIdle: false })],
    ],
  ),
)

const setup = Effect.gen(function* () {
  assertions.length = 0
  deny = false
  wakeCalls.length = 0
  activeSessions.clear()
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
        id: rootID,
        project_id: ProjectV2.ID.global,
        slug: "agent-tools-root",
        directory: "/project",
        title: "root",
        agent: "build",
        version: "test",
      },
      {
        id: childID,
        parent_id: rootID,
        project_id: ProjectV2.ID.global,
        slug: "agent-tools-child",
        directory: "/project",
        title: "child",
        agent: "build",
        version: "test",
      },
      {
        id: grandchildID,
        parent_id: childID,
        project_id: ProjectV2.ID.global,
        slug: "agent-tools-grandchild",
        directory: "/project",
        title: "grandchild",
        agent: "explore",
        version: "test",
      },
      {
        id: peerID,
        parent_id: rootID,
        project_id: ProjectV2.ID.global,
        slug: "agent-tools-peer",
        directory: "/project",
        title: "peer",
        agent: "general",
        version: "test",
      },
      {
        id: outsideID,
        project_id: ProjectV2.ID.global,
        slug: "agent-tools-outside",
        directory: "/project",
        title: "outside",
        agent: "build",
        version: "test",
      },
    ])
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

type SendInput = typeof AgentSendTool.Input.Type

const call = (tool: string, input: unknown, sessionID: SessionV2.ID, id: string) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: tool, input },
})

const send = (input: SendInput, sessionID: SessionV2.ID = childID, id = "call-agent-send") =>
  call(AgentSendTool.name, input, sessionID, id)

const inbox = (input: typeof AgentInboxTool.Input.Type = {}, id = "call-agent-inbox") =>
  call(AgentInboxTool.name, input, childID, id)

type SendOutput = {
  id: string
  to: string
  kind: string
  hop: number
  queued: boolean
  delivered: boolean
}

const sendOutput = (settlement: { output?: { structured?: unknown } }) => settlement.output?.structured as SendOutput

const collectSynthetic = () =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const published = new Array<EventV2.Payload>()
    const unsubscribe = yield* events.listen((event) =>
      Effect.sync(() => {
        if (event.type === SessionEvent.Synthetic.type) published.push(event)
      }),
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    return published
  })

const syntheticIDs = (published: ReadonlyArray<EventV2.Payload>) =>
  published.map((event) => (event.data as { messageID: string }).messageID)

describe("AgentInboxTool", () => {
  it.effect("lists the current session mailbox as JSON", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const { db } = yield* Database.Service
      yield* db
        .insert(AgentMessageTable)
        .values([
          {
            id: "msg_inbox_old",
            root_session_id: rootID,
            from_session_id: rootID,
            from_agent: "build",
            to_session_id: childID,
            kind: "note",
            body: "old note",
            hop: 1,
            status: "delivered",
            time_created: 10,
          },
          {
            id: "msg_inbox_queued",
            root_session_id: rootID,
            from_session_id: peerID,
            from_agent: "general",
            to_session_id: childID,
            kind: "question",
            body: "queued question",
            hop: 2,
            status: "queued",
            time_created: 20,
          },
        ])
        .run()
        .pipe(Effect.orDie)

      expect((yield* toolDefinitions(registry)).map((definition) => definition.name).sort()).toEqual([
        AgentInboxTool.name,
        AgentSendTool.name,
      ])

      const all = yield* settleTool(registry, inbox())
      expect(JSON.parse(all.result.value as string)).toMatchObject([
        {
          id: "msg_inbox_queued",
          rootSessionID: rootID,
          fromSessionID: peerID,
          fromAgent: "general",
          toSessionID: childID,
          kind: "question",
          body: "queued question",
          hop: 2,
          status: "queued",
        },
        { id: "msg_inbox_old", status: "delivered" },
      ])

      const unread = yield* settleTool(registry, inbox({ unread_only: true, limit: 1 }, "call-agent-inbox-unread"))
      expect(JSON.parse(unread.result.value as string)).toMatchObject([{ id: "msg_inbox_queued", status: "queued" }])
      expect(assertions).toEqual([])
    }),
  )
})

describe("AgentSendTool", () => {
  it.effect("resolves parent, root, and explicit session targets", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service
      const synthetic = yield* collectSynthetic()

      const parent = sendOutput(
        yield* settleTool(
          registry,
          send({ to: "parent", message: "to parent", kind: "question" }, childID, "call-parent"),
        ),
      )
      expect(parent).toMatchObject({ to: rootID, kind: "question", hop: 1, queued: false, delivered: true })
      expect(wakeCalls).toEqual([rootID])

      const root = sendOutput(
        yield* settleTool(registry, send({ to: "root", message: "to root" }, grandchildID, "call-root")),
      )
      expect(root).toMatchObject({ to: rootID, hop: 1, queued: false, delivered: true })

      const peer = sendOutput(
        yield* settleTool(registry, send({ to: peerID, message: "to peer" }, childID, "call-peer")),
      )
      expect(peer).toMatchObject({ to: peerID, hop: 1, queued: false, delivered: true })

      expect(wakeCalls).toEqual([rootID, rootID, peerID])
      expect(syntheticIDs(synthetic)).toEqual([parent.id, root.id, peer.id])

      const rootMessages = yield* mailbox.list({ sessionID: rootID })
      expect(rootMessages).toHaveLength(2)
      expect(rootMessages.find((message) => message.id === parent.id)).toMatchObject({
        fromSessionID: childID,
        fromAgent: toolIdentity.agent,
        toSessionID: rootID,
        status: "delivered",
      })
      expect(rootMessages.find((message) => message.id === root.id)).toMatchObject({
        fromSessionID: grandchildID,
        toSessionID: rootID,
        status: "delivered",
      })
      expect(yield* mailbox.list({ sessionID: peerID })).toMatchObject([{ id: peer.id, status: "delivered" }])
      expect(assertions).toHaveLength(3)
      expect(assertions[0]).toMatchObject({
        sessionID: childID,
        action: "agent_message",
        resources: ["*"],
        save: ["*"],
      })
    }),
  )

  it.effect("rejects cross-tree and self targets before side effects", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service

      expect(
        yield* executeTool(registry, send({ to: outsideID, message: "cross tree" }, childID, "call-cross")),
      ).toEqual({
        type: "error",
        value: "Peer target is outside this session tree",
      })
      expect(yield* executeTool(registry, send({ to: childID, message: "self" }, childID, "call-self"))).toEqual({
        type: "error",
        value: "Cannot send a peer message to the session itself",
      })
      expect(yield* mailbox.list({ sessionID: outsideID })).toEqual([])
      expect(wakeCalls).toEqual([])
      expect(assertions).toEqual([])
    }),
  )

  it.effect("rejects bodies over the byte limit before recording", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service

      expect(
        yield* executeTool(registry, send({ to: "parent", message: "x".repeat(8193) }, childID, "call-body")),
      ).toEqual({ type: "error", value: "Message exceeds the 8192 byte limit" })
      expect(yield* mailbox.list({ sessionID: rootID })).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("rejects messages past the hop limit", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service
      const { db } = yield* Database.Service
      yield* db
        .insert(AgentMessageTable)
        .values({
          id: "msg_hop_seed",
          root_session_id: rootID,
          from_session_id: peerID,
          from_agent: "general",
          to_session_id: childID,
          kind: "note",
          body: "seed",
          hop: 8,
          status: "delivered",
          time_created: 100,
        })
        .run()
        .pipe(Effect.orDie)

      expect(yield* executeTool(registry, send({ to: "parent", message: "forward" }, childID, "call-hop"))).toEqual({
        type: "error",
        value: "Peer message hop limit reached (8). Avoid forwarding messages in a loop.",
      })
      expect(yield* mailbox.list({ sessionID: rootID })).toEqual([])
      expect(wakeCalls).toEqual([])
    }),
  )

  it.effect("rate limits each sender session", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service

      for (let index = 0; index < 20; index++) {
        const settlement = yield* settleTool(
          registry,
          send({ to: "parent", message: `message ${index}` }, childID, `call-rate-${index}`),
        )
        expect(sendOutput(settlement)).toMatchObject({ to: rootID, queued: false, delivered: true })
      }
      expect(
        yield* executeTool(registry, send({ to: "parent", message: "too many" }, childID, "call-rate-denied")),
      ).toEqual({ type: "error", value: "Rate limit reached (20 messages per minute); try again later." })
      expect(yield* mailbox.list({ sessionID: rootID })).toHaveLength(20)
      expect(wakeCalls).toHaveLength(20)
    }),
  )

  it.effect("does not record or wake when permission is denied", () =>
    Effect.gen(function* () {
      yield* setup
      deny = true
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service

      expect(yield* executeTool(registry, send({ to: "parent", message: "denied" }, childID, "call-denied"))).toEqual({
        type: "error",
        value: "Permission denied: agent_send",
      })
      const deniedInbox = yield* settleTool(registry, inbox({}, "call-inbox-denied"))
      expect(JSON.parse(deniedInbox.result.value as string)).toEqual([])
      expect(yield* mailbox.list({ sessionID: rootID })).toEqual([])
      expect(wakeCalls).toEqual([])
      expect(assertions).toMatchObject([{ sessionID: childID, action: "agent_message", resources: ["*"], save: ["*"] }])
    }),
  )

  itQueued.effect("queues idle targets when idle wakeup is disabled and delivers busy targets", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const mailbox = yield* Mailbox.Service
      const synthetic = yield* collectSynthetic()

      const queued = sendOutput(
        yield* settleTool(registry, send({ to: childID, message: "queued while idle" }, rootID, "call-idle")),
      )
      expect(queued).toMatchObject({ to: childID, queued: true, delivered: false })
      expect(wakeCalls).toEqual([])
      expect(synthetic).toHaveLength(0)
      expect(yield* mailbox.list({ sessionID: childID, unreadOnly: true })).toMatchObject([
        { id: queued.id, status: "queued" },
      ])
      const unread = yield* settleTool(registry, inbox({ unread_only: true }, "call-queued-inbox"))
      expect(JSON.parse(unread.result.value as string)).toMatchObject([{ id: queued.id, status: "queued" }])

      activeSessions.add(childID)
      const delivered = sendOutput(
        yield* settleTool(registry, send({ to: childID, message: "busy delivery" }, rootID, "call-busy")),
      )
      expect(delivered).toMatchObject({ to: childID, queued: false, delivered: true })
      expect(wakeCalls).toEqual([childID])
      expect(syntheticIDs(synthetic)).toEqual([queued.id, delivered.id])
      expect((yield* mailbox.list({ sessionID: childID })).map((message) => message.status)).toEqual([
        "delivered",
        "delivered",
      ])
    }),
  )
})
