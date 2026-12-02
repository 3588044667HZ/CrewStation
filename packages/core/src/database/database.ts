export * as Database from "./database"

import { EffectDrizzleSqlite } from "@crewstation/effect-drizzle-sqlite"
import { layer as sqliteLayer } from "#sqlite"
import { Context, Effect, Layer } from "effect"
import { Global } from "../global"
import { Flag } from "../flag/flag"
import { isAbsolute, join } from "path"
import { constants, copyFileSync, existsSync, renameSync, statSync, unlinkSync } from "node:fs"
import { Identity } from "../identity"
import { DatabaseMigration } from "./migration"
import { InstallationChannel } from "../installation/version"
import { makeGlobalNode } from "../effect/app-node"

const makeDatabase = EffectDrizzleSqlite.makeWithDefaults()

// Do not block startup on multi-gigabyte profile copies. Larger databases stay
// on the legacy path until an explicit migration is available.
export const AUTO_MIGRATE_MAX_BYTES = 256 * 1024 * 1024
type DatabaseShape = Effect.Success<typeof makeDatabase>

export interface Interface {
  db: DatabaseShape
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/storage/Database") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = yield* makeDatabase

    yield* db.run("PRAGMA journal_mode = WAL")
    yield* db.run("PRAGMA synchronous = NORMAL")
    yield* db.run("PRAGMA busy_timeout = 5000")
    yield* db.run("PRAGMA cache_size = -64000")
    yield* db.run("PRAGMA foreign_keys = ON")
    yield* db.run("PRAGMA wal_checkpoint(PASSIVE)")
    yield* DatabaseMigration.apply(db)

    return { db }
  }).pipe(Effect.orDie),
)

export function layerFromPath(filename: string) {
  return layer.pipe(Layer.provide(sqliteLayer({ filename })))
}

export function databaseFilename(channel: string, disableChannel: boolean) {
  const suffix =
    ["latest", "beta", "prod"].includes(channel) || disableChannel
      ? ""
      : `-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}`
  return { current: `crewstation${suffix}.db`, legacy: `opencode${suffix}.db` }
}

function sidecar(path: string) {
  return [`${path}-wal`, `${path}-shm`].some((file) => existsSync(file))
}

// A database with a live WAL is copied only when SQLite can give us a stable
// snapshot. Until that migration is safe, keep using the legacy file so no
// sessions are lost or read from a torn copy.
export function migrateLegacyDatabase(current: string, legacy: string, maxBytes = AUTO_MIGRATE_MAX_BYTES) {
  if (existsSync(current)) return current
  if (!existsSync(legacy)) return current
  if (sidecar(legacy)) return legacy
  try {
    if (statSync(legacy).size > maxBytes) return legacy
  } catch {
    return legacy
  }

  const temporary = `${current}.migrating-${process.pid}-${Date.now()}`
  try {
    copyFileSync(legacy, temporary, constants.COPYFILE_EXCL)
    if (!statSync(temporary).isFile() || statSync(temporary).size === 0) {
      unlinkSync(temporary)
      return legacy
    }
    renameSync(temporary, current)
    return current
  } catch {
    try {
      unlinkSync(temporary)
    } catch {}
    return existsSync(current) ? current : legacy
  }
}

export function resolveDatabasePath(input: {
  dataDir: string
  channel: string
  explicit?: string
  disableChannel?: boolean
}) {
  if (input.explicit) {
    if (input.explicit === ":memory:" || isAbsolute(input.explicit)) return input.explicit
    return join(input.dataDir, input.explicit)
  }
  const names = databaseFilename(input.channel, input.disableChannel ?? false)
  return migrateLegacyDatabase(join(input.dataDir, names.current), join(input.dataDir, names.legacy))
}

export function path() {
  const disableChannel = ["1", "true"].includes(Identity.env("DISABLE_CHANNEL_DB")?.toLowerCase() ?? "")
  return resolveDatabasePath({
    dataDir: Global.Path.data,
    channel: InstallationChannel,
    explicit: Identity.env("DB"),
    disableChannel,
  })
}

export const node = makeGlobalNode({ service: Service, layer: layerFromPath(path()), deps: [] })
