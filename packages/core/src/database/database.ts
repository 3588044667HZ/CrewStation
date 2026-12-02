export * as Database from "./database"

import { EffectDrizzleSqlite } from "@crewstation/effect-drizzle-sqlite"
import { layer as sqliteLayer } from "#sqlite"
import { Context, Effect, Layer } from "effect"
import { Global } from "../global"
import { isAbsolute, join } from "path"
import { Identity } from "../identity"
import { DatabaseMigration } from "./migration"
import { InstallationChannel } from "../installation/version"
import { makeGlobalNode } from "../effect/app-node"

const makeDatabase = EffectDrizzleSqlite.makeWithDefaults()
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
  return `crewstation${suffix}.db`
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
  return join(input.dataDir, databaseFilename(input.channel, input.disableChannel ?? false))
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
