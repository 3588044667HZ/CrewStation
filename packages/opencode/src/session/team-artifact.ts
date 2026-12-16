import { LayerNode } from "@crewstation/core/effect/layer-node"
import { Database } from "@crewstation/core/database/database"
import {
  TeamArtifactTable,
  TeamArtifactVersionTable,
  type TeamArtifactRef,
} from "@crewstation/core/session/sql"
import { Context, Effect, Layer } from "effect"
import { and, asc, eq } from "drizzle-orm"
import { ulid } from "ulid"
import { Session } from "./session"
import { rootOf } from "./tree"
import type { SessionID } from "./schema"

export type ArtifactRef = TeamArtifactRef

export type Artifact = {
  rootSessionID: SessionID
  id: string
  title: string
  authorSessionID?: SessionID
  authorAgent?: string
  derivedFrom: ArtifactRef[]
  currentVersion: number
  retractedAt?: number
  retractedReason?: string
  timeCreated: number
  timeUpdated: number
}

export type Version = {
  rootSessionID: SessionID
  artifactID: string
  version: number
  content: string
  note?: string
  authorSessionID?: SessionID
  authorAgent?: string
  timeCreated: number
}

export interface Interface {
  readonly create: (input: {
    sessionID: SessionID
    title: string
    content: string
    note?: string
    derivedFrom?: readonly ArtifactRef[]
    authorSessionID: SessionID
    authorAgent?: string
  }) => Effect.Effect<{ artifact: Artifact; version: Version }, Error>
  readonly publish: (input: {
    sessionID: SessionID
    authorSessionID: SessionID
    artifactID: string
    content: string
    note?: string
    authorAgent?: string
  }) => Effect.Effect<{ artifact: Artifact; version: Version }, Error>
  readonly retract: (input: {
    sessionID: SessionID
    authorSessionID: SessionID
    artifactID: string
    reason?: string
  }) => Effect.Effect<Artifact, Error>
  readonly get: (input: {
    sessionID: SessionID
    artifactID: string
    version?: number
  }) => Effect.Effect<{ artifact: Artifact; version: Version } | undefined, Error>
  readonly list: (input: { sessionID: SessionID }) => Effect.Effect<Artifact[], Error>
  readonly versions: (input: { sessionID: SessionID; artifactID: string }) => Effect.Effect<Version[], Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/TeamArtifact") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const sessions = yield* Session.Service

    const fromRow = (row: typeof TeamArtifactTable.$inferSelect): Artifact => ({
      rootSessionID: row.root_session_id,
      id: row.id,
      title: row.title,
      ...(row.author_session_id === null ? {} : { authorSessionID: row.author_session_id }),
      ...(row.author_agent === null ? {} : { authorAgent: row.author_agent }),
      derivedFrom: row.derived_from,
      currentVersion: row.current_version,
      ...(row.retracted_at === null ? {} : { retractedAt: row.retracted_at }),
      ...(row.retracted_reason === null ? {} : { retractedReason: row.retracted_reason }),
      timeCreated: row.time_created,
      timeUpdated: row.time_updated,
    })

    const fromVersion = (row: typeof TeamArtifactVersionTable.$inferSelect): Version => ({
      rootSessionID: row.root_session_id,
      artifactID: row.artifact_id,
      version: row.version,
      content: row.content,
      ...(row.note === null ? {} : { note: row.note }),
      ...(row.author_session_id === null ? {} : { authorSessionID: row.author_session_id }),
      ...(row.author_agent === null ? {} : { authorAgent: row.author_agent }),
      timeCreated: row.time_created,
    })

    const getArtifactRow = Effect.fnUntraced(function* (rootSessionID: SessionID, artifactID: string) {
      return yield* db
        .select()
        .from(TeamArtifactTable)
        .where(and(eq(TeamArtifactTable.root_session_id, rootSessionID), eq(TeamArtifactTable.id, artifactID)))
        .get()
        .pipe(Effect.orDie)
    })

    const getVersionRow = Effect.fnUntraced(function* (rootSessionID: SessionID, artifactID: string, version: number) {
      return yield* db
        .select()
        .from(TeamArtifactVersionTable)
        .where(
          and(
            eq(TeamArtifactVersionTable.root_session_id, rootSessionID),
            eq(TeamArtifactVersionTable.artifact_id, artifactID),
            eq(TeamArtifactVersionTable.version, version),
          ),
        )
        .get()
        .pipe(Effect.orDie)
    })

    const validateDerivedFrom = Effect.fnUntraced(function* (
      rootSessionID: SessionID,
      refs: readonly ArtifactRef[],
    ) {
      const unique = new Map<string, ArtifactRef>()
      for (const ref of refs) {
        if (!ref.id || !Number.isInteger(ref.version) || ref.version < 1)
          return yield* Effect.fail(new Error(`Invalid artifact reference: ${ref.id}@${ref.version}`))
        unique.set(`${ref.id}@${ref.version}`, { id: ref.id, version: ref.version })
      }
      const list = [...unique.values()]
      for (const ref of list) {
        const artifact = yield* getArtifactRow(rootSessionID, ref.id)
        if (!artifact) return yield* Effect.fail(new Error(`Unknown derived-from artifact: ${ref.id}`))
        const version = yield* getVersionRow(rootSessionID, ref.id, ref.version)
        if (!version) return yield* Effect.fail(new Error(`Unknown derived-from artifact version: ${ref.id}@${ref.version}`))
      }
      return list
    })

    const create: Interface["create"] = Effect.fn("TeamArtifact.create")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const title = input.title.trim()
      if (!title) return yield* Effect.fail(new Error("Artifact title is required"))
      const derivedFrom = yield* validateDerivedFrom(root.id, input.derivedFrom ?? [])
      const now = Date.now()
      const artifact: Artifact = {
        rootSessionID: root.id,
        id: `art_${ulid()}`,
        title,
        authorSessionID: input.authorSessionID,
        ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        derivedFrom,
        currentVersion: 1,
        timeCreated: now,
        timeUpdated: now,
      }
      const version: Version = {
        rootSessionID: root.id,
        artifactID: artifact.id,
        version: 1,
        content: input.content,
        ...(input.note ? { note: input.note } : {}),
        authorSessionID: input.authorSessionID,
        ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        timeCreated: now,
      }
      yield* db
        .insert(TeamArtifactTable)
        .values({
          root_session_id: artifact.rootSessionID,
          id: artifact.id,
          title: artifact.title,
          author_session_id: artifact.authorSessionID ?? null,
          author_agent: artifact.authorAgent ?? null,
          derived_from: artifact.derivedFrom,
          current_version: artifact.currentVersion,
          retracted_at: null,
          retracted_reason: null,
          time_created: artifact.timeCreated,
          time_updated: artifact.timeUpdated,
        })
        .run()
        .pipe(Effect.orDie)
      yield* insertVersion(version)
      return { artifact, version }
    })

    const insertVersion = (version: Version) =>
      db
        .insert(TeamArtifactVersionTable)
        .values({
          root_session_id: version.rootSessionID,
          artifact_id: version.artifactID,
          version: version.version,
          content: version.content,
          note: version.note ?? null,
          author_session_id: version.authorSessionID ?? null,
          author_agent: version.authorAgent ?? null,
          time_created: version.timeCreated,
        })
        .run()
        .pipe(Effect.orDie)

    const publish: Interface["publish"] = Effect.fn("TeamArtifact.publish")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const row = yield* getArtifactRow(root.id, input.artifactID)
      if (!row) return yield* Effect.fail(new Error(`Artifact not found: ${input.artifactID}`))
      if (row.author_session_id !== input.authorSessionID)
        return yield* Effect.fail(
          new Error(`Only the artifact author can publish versions: ${input.artifactID}`),
        )
      if (row.retracted_at !== null)
        return yield* Effect.fail(new Error(`Artifact has been retracted: ${input.artifactID}`))
      const nextVersion = row.current_version + 1
      const now = Date.now()
      const version: Version = {
        rootSessionID: root.id,
        artifactID: row.id,
        version: nextVersion,
        content: input.content,
        ...(input.note ? { note: input.note } : {}),
        authorSessionID: input.authorSessionID,
        ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        timeCreated: now,
      }
      yield* insertVersion(version)
      yield* db
        .update(TeamArtifactTable)
        .set({ current_version: nextVersion, time_updated: now })
        .where(and(eq(TeamArtifactTable.root_session_id, root.id), eq(TeamArtifactTable.id, row.id)))
        .run()
        .pipe(Effect.orDie)
      return {
        artifact: { ...fromRow(row), currentVersion: nextVersion, timeUpdated: now },
        version,
      }
    })

    const retract: Interface["retract"] = Effect.fn("TeamArtifact.retract")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const row = yield* getArtifactRow(root.id, input.artifactID)
      if (!row) return yield* Effect.fail(new Error(`Artifact not found: ${input.artifactID}`))
      if (row.author_session_id !== input.authorSessionID)
        return yield* Effect.fail(new Error(`Only the artifact author can retract: ${input.artifactID}`))
      if (row.retracted_at !== null)
        return yield* Effect.fail(new Error(`Artifact already retracted: ${input.artifactID}`))
      const now = Date.now()
      yield* db
        .update(TeamArtifactTable)
        .set({
          retracted_at: now,
          retracted_reason: input.reason ?? null,
          time_updated: now,
        })
        .where(and(eq(TeamArtifactTable.root_session_id, root.id), eq(TeamArtifactTable.id, row.id)))
        .run()
        .pipe(Effect.orDie)
      return {
        ...fromRow(row),
        retractedAt: now,
        ...(input.reason === undefined ? {} : { retractedReason: input.reason }),
        timeUpdated: now,
      }
    })

    const get: Interface["get"] = Effect.fn("TeamArtifact.get")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const row = yield* getArtifactRow(root.id, input.artifactID)
      if (!row) return undefined
      const artifact = fromRow(row)
      const versionNumber = input.version ?? artifact.currentVersion
      const version = yield* getVersionRow(root.id, artifact.id, versionNumber)
      if (!version) return yield* Effect.fail(new Error(`Artifact version not found: ${artifact.id}@${versionNumber}`))
      return { artifact, version: fromVersion(version) }
    })

    const list: Interface["list"] = Effect.fn("TeamArtifact.list")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const rows = yield* db
        .select()
        .from(TeamArtifactTable)
        .where(eq(TeamArtifactTable.root_session_id, root.id))
        .orderBy(asc(TeamArtifactTable.time_created), asc(TeamArtifactTable.id))
        .all()
        .pipe(Effect.orDie)
      return rows.map(fromRow)
    })

    const versions: Interface["versions"] = Effect.fn("TeamArtifact.versions")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const artifact = yield* getArtifactRow(root.id, input.artifactID)
      if (!artifact) return yield* Effect.fail(new Error(`Artifact not found: ${input.artifactID}`))
      const rows = yield* db
        .select()
        .from(TeamArtifactVersionTable)
        .where(
          and(
            eq(TeamArtifactVersionTable.root_session_id, root.id),
            eq(TeamArtifactVersionTable.artifact_id, input.artifactID),
          ),
        )
        .orderBy(asc(TeamArtifactVersionTable.version))
        .all()
        .pipe(Effect.orDie)
      return rows.map(fromVersion)
    })

    return Service.of({ create, publish, retract, get, list, versions })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Session.node],
})

export * as TeamArtifact from "./team-artifact"
