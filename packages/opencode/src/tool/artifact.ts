import * as Tool from "./tool"
import DESCRIPTION from "./artifact.txt"
import { TeamArtifact } from "@/session/team-artifact"
import { TeamExperiment } from "@/session/team-experiment"
import { Effect, Schema } from "effect"

const id = "artifact"

const ArtifactRef = Schema.Struct({
  artifact_id: Schema.String,
  version: Schema.Number,
})

export const Parameters = Schema.Struct({
  action: Schema.Literals(["create", "publish", "retract", "get", "list", "versions"]).annotate({
    description: "Artifact operation",
  }),
  artifact_id: Schema.optional(Schema.String).annotate({
    description: "Artifact id for publish/retract/get/versions",
  }),
  title: Schema.optional(Schema.String).annotate({
    description: "Artifact title (create)",
  }),
  content: Schema.optional(Schema.String).annotate({
    description: "Artifact content (create/publish)",
  }),
  note: Schema.optional(Schema.String).annotate({
    description: "Version note (create/publish)",
  }),
  reason: Schema.optional(Schema.String).annotate({
    description: "Retraction reason",
  }),
  version: Schema.optional(Schema.Number).annotate({
    description: "Version to read (get); defaults to the current version",
  }),
  derived_from: Schema.optional(Schema.Array(ArtifactRef)).annotate({
    description: "create: source artifact versions this artifact derives from",
  }),
})

export const ArtifactTool = Tool.define(
  id,
  Effect.gen(function* () {
    const artifacts = yield* TeamArtifact.Service

    const run = Effect.fn("ArtifactTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      yield* ctx.ask({ permission: id, patterns: ["*"], always: ["*"], metadata: { action: params.action } })

      if (params.action === "list") {
        const list = yield* artifacts.list({ sessionID: ctx.sessionID })
        return {
          title: `artifact list (${list.length})`,
          metadata: { count: list.length },
          output: [
            `<artifacts count="${list.length}">`,
            ...list.map((artifact) => renderArtifact(artifact)),
            "</artifacts>",
          ].join("\n"),
        }
      }

      if (params.action === "versions") {
        if (!params.artifact_id) return yield* Effect.fail(new Error("artifact versions requires artifact_id"))
        const versions = yield* artifacts.versions({ sessionID: ctx.sessionID, artifactID: params.artifact_id })
        return {
          title: `artifact versions ${params.artifact_id}`,
          metadata: { artifactID: params.artifact_id, count: versions.length },
          output: [
            `<artifact_versions artifact_id="${params.artifact_id}" count="${versions.length}">`,
            ...versions.map((version) =>
              renderVersion(version.version, version.note, version.authorSessionID, version.timeCreated),
            ),
            "</artifact_versions>",
          ].join("\n"),
        }
      }

      if (params.action === "get") {
        if (!params.artifact_id) return yield* Effect.fail(new Error("artifact get requires artifact_id"))
        const found = yield* artifacts.get({
          sessionID: ctx.sessionID,
          artifactID: params.artifact_id,
          version: params.version,
        })
        if (!found) return yield* Effect.fail(new Error(`Artifact not found: ${params.artifact_id}`))
        return {
          title: `artifact get ${found.artifact.id}@${found.version.version}`,
          metadata: {
            artifactID: found.artifact.id,
            version: found.version.version,
            currentVersion: found.artifact.currentVersion,
            retracted: found.artifact.retractedAt !== undefined,
          },
          output: [
            `<artifact ${artifactAttrs(found.artifact, found.version.version)}>`,
            ...(found.artifact.retractedReason
              ? [`<retraction>${found.artifact.retractedReason}</retraction>`]
              : []),
            `<content>${found.version.content}</content>`,
            ...(found.version.note ? [`<note>${found.version.note}</note>`] : []),
            "</artifact>",
          ].join("\n"),
        }
      }

      if (params.action === "create") {
        if (!params.title) return yield* Effect.fail(new Error("artifact create requires title"))
        if (params.content === undefined) return yield* Effect.fail(new Error("artifact create requires content"))
        const result = yield* artifacts.create({
          sessionID: ctx.sessionID,
          authorSessionID: ctx.sessionID,
          authorAgent: ctx.agent,
          title: params.title,
          content: params.content,
          note: params.note,
          derivedFrom: params.derived_from?.map((ref) => ({ id: ref.artifact_id, version: ref.version })),
        })
        yield* TeamExperiment.record({
          type: "team.artifact",
          rootSessionID: result.artifact.rootSessionID,
          action: "create",
          artifactID: result.artifact.id,
          version: result.version.version,
          derivedFrom: result.artifact.derivedFrom.length,
        })
        return {
          title: `artifact create ${result.artifact.id}`,
          metadata: {
            artifactID: result.artifact.id,
            version: result.version.version,
            derivedFrom: result.artifact.derivedFrom,
          },
          output: renderArtifact(result.artifact),
        }
      }

      if (!params.artifact_id) return yield* Effect.fail(new Error(`artifact ${params.action} requires artifact_id`))

      if (params.action === "retract") {
        const artifact = yield* artifacts.retract({
          sessionID: ctx.sessionID,
          authorSessionID: ctx.sessionID,
          artifactID: params.artifact_id,
          reason: params.reason,
        })
        yield* TeamExperiment.record({
          type: "team.artifact",
          rootSessionID: artifact.rootSessionID,
          action: "retract",
          artifactID: artifact.id,
          version: artifact.currentVersion,
        })
        return {
          title: `artifact retract ${artifact.id}`,
          metadata: { artifactID: artifact.id, retracted: true },
          output: renderArtifact(artifact),
        }
      }

      if (params.content === undefined) return yield* Effect.fail(new Error("artifact publish requires content"))
      const result = yield* artifacts.publish({
        sessionID: ctx.sessionID,
        authorSessionID: ctx.sessionID,
        authorAgent: ctx.agent,
        artifactID: params.artifact_id,
        content: params.content,
        note: params.note,
      })
      yield* TeamExperiment.record({
        type: "team.artifact",
        rootSessionID: result.artifact.rootSessionID,
        action: "publish",
        artifactID: result.artifact.id,
        version: result.version.version,
      })
      return {
        title: `artifact publish ${result.artifact.id}@${result.version.version}`,
        metadata: { artifactID: result.artifact.id, version: result.version.version },
        output: renderArtifact(result.artifact),
      }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(
          Effect.orDie,
          Effect.map((result): Tool.ExecuteResult => result),
        ),
    }
  }),
)

function renderArtifact(artifact: TeamArtifact.Artifact, version?: number) {
  const attrs = artifactAttrs(artifact, version)
  return [
    `<artifact ${attrs}${artifact.retractedReason ? ` retracted_reason="${quote(artifact.retractedReason)}"` : ""} />`,
  ].join("\n")
}

function artifactAttrs(artifact: TeamArtifact.Artifact, version?: number) {
  return [
    `id="${artifact.id}"`,
    ...(version === undefined ? [] : [`version="${version}"`]),
    `current_version="${artifact.currentVersion}"`,
    `title="${quote(artifact.title)}"`,
    ...(artifact.authorSessionID ? [`author_session_id="${artifact.authorSessionID}"`] : []),
    ...(artifact.authorAgent ? [`author_agent="${quote(artifact.authorAgent)}"`] : []),
    ...(artifact.derivedFrom.length
      ? [`derived_from="${artifact.derivedFrom.map((ref) => `${ref.id}@${ref.version}`).join(",")}"`]
      : []),
    `retracted="${artifact.retractedAt !== undefined}"`,
  ].join(" ")
}

function renderVersion(version: number, note: string | undefined, author: string | undefined, at: number) {
  return `<version n="${version}"${author ? ` author_session_id="${author}"` : ""} time="${at}"${note ? ` note="${quote(note)}"` : ""} />`
}

function quote(value: string) {
  return value.replace(/["\r\n]+/g, " ").trim()
}
