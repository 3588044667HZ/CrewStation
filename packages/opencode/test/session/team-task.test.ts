import { afterEach, describe, expect } from "bun:test"
import { Database } from "@crewstation/core/database/database"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { SessionProjector } from "@crewstation/core/session/projector"
import { TeamTaskTable } from "@crewstation/core/session/sql"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { BackgroundJob } from "@/background/job"
import { Config } from "@/config/config"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Session } from "@/session/session"
import { TeamTask } from "@/session/team-task"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const layer = LayerNode.compile(
  LayerNode.group([
    BackgroundJob.node,
    EventV2Bridge.node,
    Config.node,
    Session.node,
    SessionProjector.node,
    TeamTask.node,
    Database.node,
  ]),
)

const it = testEffect(layer)

const seed = Effect.fn("TeamTaskTest.seed")(function* () {
  const sessions = yield* Session.Service
  const root = yield* sessions.create({ title: "root" })
  const child = yield* sessions.create({ parentID: root.id, title: "child" })
  const grandchild = yield* sessions.create({ parentID: child.id, title: "grandchild" })
  return { root, child, grandchild }
})

describe("session.team-task", () => {
  it.instance("creates and shares a task board across the session tree", () =>
    Effect.gen(function* () {
      const tasks = yield* TeamTask.Service
      const { root, child, grandchild } = yield* seed()
      const created = yield* tasks.create({
        sessionID: child.id,
        subject: "  inspect files  ",
        description: "read the parser",
        owner: "worker-a",
        authorAgent: "coder",
      })
      expect(created.rootSessionID).toBe(root.id)
      expect(created.subject).toBe("inspect files")
      expect(created.status).toBe("pending")
      expect(created.version).toBe(1)

      const got = yield* tasks.get({ sessionID: grandchild.id, taskID: created.id })
      expect(got?.owner).toBe("worker-a")
      const updated = yield* tasks.update({
        sessionID: grandchild.id,
        taskID: created.id,
        expectedVersion: 1,
        status: "in_progress",
        evidence: "opened parser",
      })
      expect(updated.version).toBe(2)
      expect(updated.status).toBe("in_progress")
      expect((yield* tasks.list({ sessionID: root.id })).map((task) => task.id)).toEqual([created.id])
    }),
  )

  it.instance("blocks work on unfinished dependencies and rejects cycles", () =>
    Effect.gen(function* () {
      const tasks = yield* TeamTask.Service
      const { root } = yield* seed()
      const first = yield* tasks.create({ sessionID: root.id, subject: "first" })
      const second = yield* tasks.create({ sessionID: root.id, subject: "second", blockedBy: [first.id] })

      const blocked = yield* tasks.update({ sessionID: root.id, taskID: second.id, status: "in_progress" }).pipe(Effect.exit)
      expect(blocked._tag).toBe("Failure")

      const cycle = yield* tasks
        .update({ sessionID: root.id, taskID: first.id, addBlockedBy: [second.id] })
        .pipe(Effect.exit)
      expect(cycle._tag).toBe("Failure")

      const unknown = yield* tasks.create({ sessionID: root.id, subject: "bad", blockedBy: ["tsk_missing"] }).pipe(Effect.exit)
      expect(unknown._tag).toBe("Failure")

      yield* tasks.update({ sessionID: root.id, taskID: first.id, status: "completed", evidence: "done" })
      const started = yield* tasks.update({ sessionID: root.id, taskID: second.id, status: "in_progress" })
      expect(started.status).toBe("in_progress")
    }),
  )

  it.instance("enforces compare-and-swap versions", () =>
    Effect.gen(function* () {
      const tasks = yield* TeamTask.Service
      const { root } = yield* seed()
      const task = yield* tasks.create({ sessionID: root.id, subject: "task" })
      const conflict = yield* tasks
        .update({ sessionID: root.id, taskID: task.id, expectedVersion: 99, description: "x" })
        .pipe(Effect.exit)
      expect(conflict._tag).toBe("Failure")
      const ok = yield* tasks.update({ sessionID: root.id, taskID: task.id, expectedVersion: 1, description: "x" })
      expect(ok.version).toBe(2)
    }),
  )

  it.instance("reports unfinished owned tasks and isolates separate trees", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const tasks = yield* TeamTask.Service
      const { root, child } = yield* seed()
      const other = yield* sessions.create({ title: "other" })
      const open = yield* tasks.create({ sessionID: root.id, subject: "open", owner: "worker-a" })
      const done = yield* tasks.create({ sessionID: root.id, subject: "done", owner: "worker-a" })
      yield* tasks.update({ sessionID: root.id, taskID: done.id, status: "completed" })
      yield* tasks.create({ sessionID: other.id, subject: "other tree", owner: "worker-a" })

      const unfinished = yield* tasks.unfinishedOwnedBy({ sessionID: child.id, owners: ["worker-a"] })
      expect(unfinished.map((task) => task.id)).toEqual([open.id])
      expect(yield* tasks.list({ sessionID: other.id })).toHaveLength(1)
    }),
  )

  it.instance("removing the root session clears its task board", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const tasks = yield* TeamTask.Service
      const { db } = yield* Database.Service
      const { root } = yield* seed()
      yield* tasks.create({ sessionID: root.id, subject: "task" })
      yield* sessions.remove(root.id)
      const rows = yield* db.select().from(TeamTaskTable).where(eq(TeamTaskTable.root_session_id, root.id)).all()
      expect(rows).toHaveLength(0)
    }),
  )
})
