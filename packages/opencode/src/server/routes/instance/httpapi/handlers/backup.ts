import { Backup } from "@opencode-ai/core/backup/backup"
import { BackupStatus as BackupState } from "@opencode-ai/core/backup/status"
import { ServerAuth } from "@/server/auth"
import { Effect, Option } from "effect"
import { HttpServerRequest } from "effect/unstable/http"
import { HttpApiBuilder, HttpApiError } from "effect/unstable/httpapi"
import { BackupApiError } from "../groups/backup"
import type { BackupConfigureInput, BackupRunResult, BackupStatus } from "@opencode-ai/schema/backup"
import { RootHttpApi } from "../api"

export const backupHandlers = HttpApiBuilder.group(RootHttpApi, "backup", (handlers) =>
  Effect.gen(function* () {
    const backup = yield* Backup.Service

    const fail = (error: Backup.BackupError) =>
      new BackupApiError({ name: "BackupError", data: { message: error.message } })

    const status = Effect.fn("BackupHttpApi.status")(function* () {
      const settings = yield* backup.settings()
      const current = yield* backup.status()
      const tokenConfigured = yield* backup.authConfigured()
      return {
        running: current.running,
        lastRunAt: current.lastRunAt,
        lastSuccessAt: current.lastSuccessAt,
        lastError: current.lastError,
        lastSnapshotID: current.lastSnapshotID,
        lastLogicalBytes: current.lastLogicalBytes,
        lastUploadedBytes: current.lastUploadedBytes,
        lastDurationMs: current.lastDurationMs,
        configured: Boolean(settings.server && settings.username && tokenConfigured),
        enabled: settings.enabled,
        server: settings.server,
        username: settings.username,
        schedule: settings.schedule,
        retention: settings.retention,
        tokenConfigured,
      } satisfies BackupStatus
    })

    const run = Effect.fn("BackupHttpApi.run")(function* () {
      if (!(yield* backup.ready())) {
        return yield* new BackupApiError({ name: "BackupError", data: { message: "Backup is not configured" } })
      }
      const current = yield* backup.status().pipe(Effect.mapError(fail))
      if (current.running) {
        return {
          running: true,
          skipped: true,
          durationMs: 0,
          reason: "another backup is already running",
        } satisfies BackupRunResult
      }
      yield* backup
        .run({ waitForLock: false })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("backup run failed", { message: BackupState.sanitizeError(cause) }),
          ),
          Effect.forkDetach,
        )
      return { running: true, skipped: false, durationMs: 0 } satisfies BackupRunResult
    })

    const snapshots = Effect.fn("BackupHttpApi.snapshots")(function* (ctx: { query: { limit?: number } }) {
      if (!(yield* backup.ready())) {
        return yield* new BackupApiError({ name: "BackupError", data: { message: "Backup is not configured" } })
      }
      const list = yield* backup.list().pipe(Effect.mapError(fail))
      return list.slice(0, ctx.query.limit ?? list.length).map((snapshot) => ({
        id: snapshot.id,
        createdAt: snapshot.created_at,
        totalBytes: snapshot.total_bytes,
        fileCount: snapshot.file_count ?? snapshot.files.length,
      }))
    })

    const configure = Effect.fn("BackupHttpApi.configure")(function* (ctx: {
      payload: BackupConfigureInput
      request: HttpServerRequest.HttpServerRequest
    }) {
      const auth = Option.getOrUndefined(yield* Effect.serviceOption(ServerAuth.Config))
      if (!auth || !ServerAuth.required(auth)) {
        const address = Option.getOrUndefined(ctx.request.remoteAddress)
        const proxied = Boolean(ctx.request.headers["x-forwarded-for"] || ctx.request.headers["forwarded"])
        if (!isLoopbackAddress(address) || proxied) {
          return yield* new BackupApiError({
            name: "BackupError",
            data: { message: "Backup configuration requires server authentication or a loopback connection" },
          })
        }
      }
      yield* backup.configure(ctx.payload).pipe(Effect.mapError(fail))
      return yield* status().pipe(Effect.mapError(fail))
    })

    return handlers
      .handle("status", () => status().pipe(Effect.mapError(fail)))
      .handle("run", () => run())
      .handle("snapshots", (ctx) => snapshots(ctx))
      .handle("configure", (ctx) => configure(ctx))
  }),
)

function isLoopbackAddress(address: string | undefined) {
  if (!address) return true
  const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address
  return normalized === "::1" || /^127\./.test(normalized)
}
