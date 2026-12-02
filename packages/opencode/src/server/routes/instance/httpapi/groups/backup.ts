import {
  BackupConfigureInput,
  BackupRunResult,
  BackupSnapshotSummary,
  BackupStatus,
} from "@opencode-ai/schema/backup"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { described } from "./metadata"

const root = "/backup"

export class BackupApiError extends Schema.ErrorClass<BackupApiError>("BackupError")(
  {
    name: Schema.Literal("BackupError"),
    data: Schema.Struct({ message: Schema.String }),
  },
  { httpApiStatus: 400 },
) {}

const SnapshotQuery = Schema.Struct({
  limit: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))),
})

export const BackupApi = HttpApi.make("backup").add(
  HttpApiGroup.make("backup")
    .add(
      HttpApiEndpoint.get("status", `${root}/status`, {
        success: described(BackupStatus, "Backup status"),
        error: BackupApiError,
      }).annotateMerge(
        OpenApi.annotations({ identifier: "backup.status", summary: "Backup status" }),
      ),
    )
    .add(
      HttpApiEndpoint.post("run", `${root}/run`, {
        success: described(BackupRunResult, "Backup run scheduled"),
        error: BackupApiError,
      }).annotateMerge(OpenApi.annotations({ identifier: "backup.run", summary: "Run backup" })),
    )
    .add(
      HttpApiEndpoint.get("snapshots", `${root}/snapshots`, {
        query: SnapshotQuery,
        success: described(Schema.Array(BackupSnapshotSummary), "Backup snapshots"),
        error: [BackupApiError, HttpApiError.BadRequest],
      }).annotateMerge(OpenApi.annotations({ identifier: "backup.snapshots", summary: "List backup snapshots" })),
    )
    .add(
      HttpApiEndpoint.post("configure", `${root}/configure`, {
        payload: BackupConfigureInput,
        success: described(BackupStatus, "Backup configured"),
        error: BackupApiError,
      }).annotateMerge(OpenApi.annotations({ identifier: "backup.configure", summary: "Configure backup" })),
    )
    .annotateMerge(OpenApi.annotations({ title: "backup", description: "Local database backup routes." })),
)
