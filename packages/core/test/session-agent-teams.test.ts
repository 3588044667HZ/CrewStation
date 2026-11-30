import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { Database } from "@opencode-ai/core/database/database"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { EventV2 } from "@opencode-ai/core/event"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionV2 } from "@opencode-ai/core/session"
import { Blackboard } from "@opencode-ai/core/session/blackboard"
import { Mailbox } from "@opencode-ai/core/session/mailbox"
import { renderPeerMessage } from "@opencode-ai/core/session/peer-message"
import { AgentMessageTable, BlackboardTable, SessionTable } from "@opencode-ai/core/session/sql"
import { SessionStore } from "@opencode-ai/core/session/store"
import { SessionEvent } from "@opencode-ai/schema/session-event"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, EventV2.node, SessionStore.node, Blackboard.node, Mailbox.node]),
  ),
)

const root = SessionV2.ID.make("ses_teams_root")
const child = SessionV2.ID.make("ses_teams_child")
const grandchild = SessionV2.ID.make("ses_teams_grandchild")
const peer = SessionV2.ID.make("ses_teams_peer")

const setup = Effect.gen(function* () {
  const { db } = yield* Database.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: ProjectV2.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  const sessions = [
    { id: root, parent: undefined, title: "root" },
    { id: child, parent: root, title: "child" },
    { id: grandchild, parent: child, title: "grandchild" },
    { id: peer, parent: root, title: "peer" },
  ]
  for (const session of sessions) {
    yield* db
      .insert(SessionTable)
      .values({
        id: session.id,
        project_id: ProjectV2.ID.global,
        parent_id: session.parent,
        slug: session.id,
        directory: "/project",
        title: session.title,
        version: "test",
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
  }
  yield* db
    .insert(BlackboardTable)
    .values([
      {
        root_session_id: root,
        key: "zeta",
        value: "last",
        author_session_id: peer,
        author_agent: "explore",
        version: 1,
        time_created: 2,
        time_updated: 2,
      },
      {
        root_session_id: root,
        key: "alpha",
        value: "first",
        author_session_id: root,
        author_agent: "build",
        version: 2,
        time_created: 1,
        time_updated: 3,
      },
      {
        root_session_id: child,
        key: "nested",
        value: "not shared",
        version: 1,
        time_created: 1,
        time_updated: 1,
      },
    ])
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(AgentMessageTable)
    .values([
      {
        id: "msg_teams_old",
        root_session_id: root,
        from_session_id: peer,
        from_agent: "explore",
        to_session_id: child,
        kind: "note",
        body: "old note",
        hop: 1,
        status: "delivered",
        time_created: 10,
      },
      {
        id: "msg_teams_queued",
        root_session_id: root,
        from_session_id: peer,
        from_agent: "explore",
        to_session_id: child,
        kind: "question",
        body: "queued question",
        hop: 2,
        status: "queued",
        time_created: 20,
      },
      {
        id: "msg_teams_other",
        root_session_id: root,
        from_session_id: child,
        to_session_id: root,
        kind: "answer",
        body: "not for child",
        hop: 3,
        status: "delivered",
        time_created: 30,
      },
    ])
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

describe("Session blackboard", () => {
  it.effect("resolves the root session and lists entries ordered by key", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      const entries = yield* board.list({ sessionID: grandchild })

      expect(entries.map((entry) => entry.key)).toEqual(["alpha", "zeta"])
      expect(entries[0]).toMatchObject({
        rootSessionID: root,
        key: "alpha",
        value: "first",
        authorSessionID: root,
        authorAgent: "build",
        version: 2,
      })
    }),
  )

  it.effect("filters entries by prefix", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      expect(yield* board.list({ sessionID: child, prefix: "z" })).toMatchObject([
        { rootSessionID: root, key: "zeta", value: "last" },
      ])
    }),
  )

  it.effect("gets one entry and returns undefined for a missing key", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      expect(yield* board.get({ sessionID: child, key: "alpha" })).toMatchObject({
        rootSessionID: root,
        key: "alpha",
      })
      expect(yield* board.get({ sessionID: child, key: "missing" })).toBeUndefined()
    }),
  )

  it.effect("rejects an unknown session", () =>
    Effect.gen(function* () {
      const board = yield* Blackboard.Service
      const missing = SessionV2.ID.make("ses_teams_missing")

      expect(
        yield* board.list({ sessionID: missing }).pipe(
          Effect.flip,
          Effect.map((error) => [error._tag, error.sessionID]),
        ),
      ).toEqual(["Session.NotFoundError", missing])
    }),
  )

  it.effect("writes under the root session, appends sections, and removes entries", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      const put = yield* board.put({
        sessionID: grandchild,
        key: "beta",
        value: "first",
        authorSessionID: grandchild,
        authorAgent: "general",
      })
      expect(put).toMatchObject({
        rootSessionID: root,
        key: "beta",
        value: "first",
        authorSessionID: grandchild,
        authorAgent: "general",
        version: 1,
      })
      expect(yield* board.get({ sessionID: child, key: "beta" })).toMatchObject({ value: "first", version: 1 })

      const appended = yield* board.put({
        sessionID: child,
        key: "beta",
        value: "second",
        mode: "append",
        authorSessionID: child,
        authorAgent: "explore",
      })
      expect(appended).toMatchObject({
        rootSessionID: root,
        value: "first\n\n---\n[explore]\nsecond",
        authorSessionID: child,
        authorAgent: "explore",
        version: 2,
        timeCreated: put.timeCreated,
      })

      yield* board.remove({ sessionID: grandchild, key: "beta" })
      expect(yield* board.get({ sessionID: child, key: "beta" })).toBeUndefined()
      expect((yield* board.list({ sessionID: child })).map((entry) => entry.key)).toEqual(["alpha", "zeta"])
    }),
  )

  it.effect("rejects a stale compare-and-swap version and accepts a matching one", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      const conflict = yield* board
        .put({ sessionID: child, key: "alpha", value: "clobbered", ifVersion: 1 })
        .pipe(Effect.flip)
      expect(conflict._tag).toBe("SessionBlackboard.Error")
      expect(conflict.message).toContain('Blackboard version conflict for "alpha"')
      expect(yield* board.get({ sessionID: child, key: "alpha" })).toMatchObject({ value: "first", version: 2 })

      expect(yield* board.put({ sessionID: child, key: "alpha", value: "updated", ifVersion: 2 })).toMatchObject({
        value: "updated",
        version: 3,
      })
    }),
  )

  it.effect("enforces key and value byte limits", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service

      const empty = yield* board.put({ sessionID: child, key: "", value: "x" }).pipe(Effect.flip)
      expect(empty.message).toContain("key is required")

      const tooLarge = yield* board
        .put({ sessionID: child, key: "large", value: "hello", maxValueBytes: 4 })
        .pipe(Effect.flip)
      expect(tooLarge.message).toContain("exceeds 4 bytes")

      const appendTooLarge = yield* board
        .put({ sessionID: child, key: "alpha", value: "hello", mode: "append", maxValueBytes: 10 })
        .pipe(Effect.flip)
      expect(appendTooLarge.message).toContain("exceeds 10 bytes")

      const keyLimit = yield* board.put({ sessionID: child, key: "gamma", value: "x", maxKeys: 2 }).pipe(Effect.flip)
      expect(keyLimit.message).toContain("key limit reached (2)")
    }),
  )

  it.effect("publishes BlackboardChanged with the root session and location", () =>
    Effect.gen(function* () {
      yield* setup
      const board = yield* Blackboard.Service
      const events = yield* EventV2.Service
      const published = new Array<EventV2.Payload>()
      const unsubscribe = yield* events.listen((event) =>
        Effect.sync(() => {
          if (event.type === SessionEvent.BlackboardChanged.type) published.push(event)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)

      yield* board.put({
        sessionID: grandchild,
        key: "delta",
        value: "value",
        authorSessionID: grandchild,
        authorAgent: "explore",
      })

      expect(published).toHaveLength(1)
      expect(published[0]?.data).toMatchObject({
        sessionID: root,
        key: "delta",
        version: 1,
        authorSessionID: grandchild,
        authorAgent: "explore",
      })
      expect(published[0]?.location).toMatchObject({ directory: "/project" })
    }),
  )
})

describe("Session mailbox", () => {
  it.effect("lists only messages delivered to the session in descending time order", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service

      const messages = yield* mailbox.list({ sessionID: child })

      expect(messages.map((message) => message.id)).toEqual(["msg_teams_queued", "msg_teams_old"])
      expect(messages[0]).toMatchObject({
        rootSessionID: root,
        fromSessionID: peer,
        fromAgent: "explore",
        toSessionID: child,
        kind: "question",
        body: "queued question",
        hop: 2,
        status: "queued",
      })
    }),
  )

  it.effect("filters unread messages and honors the limit", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service

      expect(yield* mailbox.list({ sessionID: child, unreadOnly: true })).toMatchObject([
        { id: "msg_teams_queued", status: "queued" },
      ])
      expect(yield* mailbox.list({ sessionID: child, limit: 1 })).toMatchObject([{ id: "msg_teams_queued" }])
    }),
  )

  it.effect("records messages under the sender root and publishes AgentMessageSent", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service
      const events = yield* EventV2.Service
      const published = new Array<EventV2.Payload>()
      const unsubscribe = yield* events.listen((event) =>
        Effect.sync(() => {
          if (event.type === SessionEvent.AgentMessageSent.type) published.push(event)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)

      const message = yield* mailbox.record({
        id: "msg_teams_recorded",
        fromSessionID: grandchild,
        fromAgent: "general",
        toSessionID: peer,
        kind: "note",
        body: "recorded body",
        hop: 4,
        status: "queued",
      })

      expect(message).toMatchObject({
        rootSessionID: root,
        fromSessionID: grandchild,
        fromAgent: "general",
        toSessionID: peer,
        kind: "note",
        body: "recorded body",
        hop: 4,
        status: "queued",
      })
      expect(yield* mailbox.list({ sessionID: peer, unreadOnly: true })).toMatchObject([
        { id: "msg_teams_recorded", status: "queued" },
      ])
      expect(published).toHaveLength(1)
      expect(published[0]?.data).toMatchObject({
        sessionID: root,
        messageID: "msg_teams_recorded",
        from: grandchild,
        fromAgent: "general",
        to: peer,
        kind: "note",
        hop: 4,
      })
      expect(published[0]?.location).toMatchObject({ directory: "/project" })
    }),
  )

  it.effect("reports the hop of the most recent message delivered to a session", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service

      expect(yield* mailbox.lastHop(child)).toBe(2)
      expect(yield* mailbox.lastHop(root)).toBe(3)
      expect(yield* mailbox.lastHop(grandchild)).toBe(0)
    }),
  )

  it.effect("pulls queued messages atomically and marks them delivered", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service
      const { db } = yield* Database.Service
      yield* db
        .insert(AgentMessageTable)
        .values({
          id: "msg_teams_later",
          root_session_id: root,
          from_session_id: peer,
          from_agent: "explore",
          to_session_id: child,
          kind: "note",
          body: "later note",
          hop: 3,
          status: "queued",
          time_created: 40,
        })
        .run()
        .pipe(Effect.orDie)

      expect(yield* mailbox.pullQueued(child)).toMatchObject([
        { id: "msg_teams_queued", status: "delivered" },
        { id: "msg_teams_later", status: "delivered" },
      ])
      expect(yield* mailbox.pullQueued(child)).toEqual([])
      expect(yield* mailbox.list({ sessionID: child, unreadOnly: true })).toEqual([])
      expect(
        (yield* mailbox.list({ sessionID: child })).find((message) => message.id === "msg_teams_queued"),
      ).toMatchObject({ status: "delivered" })
    }),
  )

  it.effect("flushes queued messages as synthetic peer envelopes", () =>
    Effect.gen(function* () {
      yield* setup
      const mailbox = yield* Mailbox.Service
      const events = yield* EventV2.Service
      const { db } = yield* Database.Service
      const published = new Array<EventV2.Payload>()
      const unsubscribe = yield* events.listen((event) =>
        Effect.sync(() => {
          if (event.type === SessionEvent.Synthetic.type) published.push(event)
        }),
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* db
        .insert(AgentMessageTable)
        .values({
          id: "msg_teams_flush",
          root_session_id: root,
          from_session_id: peer,
          from_agent: "explore",
          to_session_id: child,
          kind: "note",
          body: "flush body",
          hop: 5,
          status: "queued",
          time_created: 40,
        })
        .run()
        .pipe(Effect.orDie)

      expect(yield* mailbox.flush(child)).toBe(2)
      expect(published).toHaveLength(2)
      expect(published[0]?.data).toMatchObject({
        sessionID: child,
        messageID: "msg_teams_queued",
        text: renderPeerMessage({
          id: "msg_teams_queued",
          kind: "question",
          hop: 2,
          from: { sessionID: peer, agent: "explore" },
          to: { sessionID: child },
          body: "queued question",
        }),
      })
      expect(published[0]?.location).toMatchObject({ directory: "/project" })
      expect(published[1]?.data).toMatchObject({
        sessionID: child,
        messageID: "msg_teams_flush",
        text: renderPeerMessage({
          id: "msg_teams_flush",
          kind: "note",
          hop: 5,
          from: { sessionID: peer, agent: "explore" },
          to: { sessionID: child },
          body: "flush body",
        }),
      })
      expect(published[1]?.location).toMatchObject({ directory: "/project" })
      expect(yield* mailbox.flush(child)).toBe(0)
      expect(yield* mailbox.list({ sessionID: child, unreadOnly: true })).toEqual([])
    }),
  )
})
