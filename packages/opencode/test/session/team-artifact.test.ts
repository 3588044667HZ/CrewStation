import { afterEach, describe, expect } from "bun:test"
import { Database } from "@crewstation/core/database/database"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { SessionProjector } from "@crewstation/core/session/projector"
import { TeamArtifactTable, TeamArtifactVersionTable } from "@crewstation/core/session/sql"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { BackgroundJob } from "@/background/job"
import { Config } from "@/config/config"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Session } from "@/session/session"
import { TeamArtifact } from "@/session/team-artifact"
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
    TeamArtifact.node,
    Database.node,
  ]),
)

const it = testEffect(layer)

const seed = Effect.fn("TeamArtifactTest.seed")(function* () {
  const sessions = yield* Session.Service
  const root = yield* sessions.create({ title: "root" })
  const child = yield* sessions.create({ parentID: root.id, title: "child" })
  return { root, child }
})

describe("session.team-artifact", () => {
  it.instance("authors publish immutable versions and the author alone can retract", () =>
    Effect.gen(function* () {
      const artifacts = yield* TeamArtifact.Service
      const { root, child } = yield* seed()
      const created = yield* artifacts.create({
        sessionID: root.id,
        authorSessionID: root.id,
        authorAgent: "lead",
        title: "  plan  ",
        content: "v1",
        note: "initial",
      })
      expect(created.artifact.title).toBe("plan")
      expect(created.version.version).toBe(1)

      const denied = yield* artifacts
        .publish({ sessionID: child.id, authorSessionID: child.id, artifactID: created.artifact.id, content: "hack" })
        .pipe(Effect.exit)
      expect(denied._tag).toBe("Failure")

      const published = yield* artifacts.publish({
        sessionID: root.id,
        authorSessionID: root.id,
        artifactID: created.artifact.id,
        content: "v2",
      })
      expect(published.version.version).toBe(2)
      expect(published.artifact.currentVersion).toBe(2)

      const first = yield* artifacts.get({ sessionID: child.id, artifactID: created.artifact.id, version: 1 })
      expect(first?.version.content).toBe("v1")
      const second = yield* artifacts.get({ sessionID: child.id, artifactID: created.artifact.id })
      expect(second?.version.content).toBe("v2")
      expect((yield* artifacts.versions({ sessionID: child.id, artifactID: created.artifact.id })).map((v) => v.content)).toEqual(["v1", "v2"])

      const retractDenied = yield* artifacts
        .retract({ sessionID: child.id, authorSessionID: child.id, artifactID: created.artifact.id })
        .pipe(Effect.exit)
      expect(retractDenied._tag).toBe("Failure")
      const retracted = yield* artifacts.retract({
        sessionID: root.id,
        authorSessionID: root.id,
        artifactID: created.artifact.id,
        reason: "superseded",
      })
      expect(typeof retracted.retractedAt).toBe("number")
      expect(retracted.retractedReason).toBe("superseded")
      const publishAfterRetract = yield* artifacts
        .publish({ sessionID: root.id, authorSessionID: root.id, artifactID: created.artifact.id, content: "v3" })
        .pipe(Effect.exit)
      expect(publishAfterRetract._tag).toBe("Failure")
    }),
  )

  it.instance("derived artifacts must reference existing versions and keep their own author", () =>
    Effect.gen(function* () {
      const artifacts = yield* TeamArtifact.Service
      const { root, child } = yield* seed()
      const base = yield* artifacts.create({
        sessionID: root.id,
        authorSessionID: root.id,
        title: "base",
        content: "base v1",
      })
      const missing = yield* artifacts
        .create({
          sessionID: child.id,
          authorSessionID: child.id,
          title: "bad",
          content: "x",
          derivedFrom: [{ id: base.artifact.id, version: 99 }],
        })
        .pipe(Effect.exit)
      expect(missing._tag).toBe("Failure")

      const derived = yield* artifacts.create({
        sessionID: child.id,
        authorSessionID: child.id,
        authorAgent: "worker",
        title: "derived",
        content: "extends base",
        derivedFrom: [{ id: base.artifact.id, version: 1 }],
      })
      expect(derived.artifact.authorSessionID).toBe(child.id)
      expect(derived.artifact.derivedFrom).toEqual([{ id: base.artifact.id, version: 1 }])
      expect((yield* artifacts.list({ sessionID: root.id })).map((item) => item.id)).toEqual([
        base.artifact.id,
        derived.artifact.id,
      ])
    }),
  )

  it.instance("isolates artifacts between trees and removes them with the root session", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const artifacts = yield* TeamArtifact.Service
      const { db } = yield* Database.Service
      const { root, child } = yield* seed()
      const other = yield* sessions.create({ title: "other" })
      const created = yield* artifacts.create({
        sessionID: root.id,
        authorSessionID: root.id,
        title: "scoped",
        content: "x",
      })
      expect(yield* artifacts.get({ sessionID: other.id, artifactID: created.artifact.id })).toBeUndefined()

      yield* sessions.remove(root.id)
      const artifactRows = yield* db
        .select()
        .from(TeamArtifactTable)
        .where(eq(TeamArtifactTable.root_session_id, root.id))
        .all()
      const versionRows = yield* db
        .select()
        .from(TeamArtifactVersionTable)
        .where(eq(TeamArtifactVersionTable.root_session_id, root.id))
        .all()
      expect(artifactRows).toHaveLength(0)
      expect(versionRows).toHaveLength(0)
      expect(child.parentID).toBe(root.id)
    }),
  )
})
