import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { Database } from "@opencode-ai/core/database/database"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionV2 } from "@opencode-ai/core/session"
import { Blackboard } from "@opencode-ai/core/session/blackboard"
import { Mailbox } from "@opencode-ai/core/session/mailbox"
import { AgentMessageTable, BlackboardTable, SessionTable } from "@opencode-ai/core/session/sql"
import { SessionStore } from "@opencode-ai/core/session/store"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, SessionStore.node, Blackboard.node, Mailbox.node])),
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
})
