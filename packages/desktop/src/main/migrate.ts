import { app } from "electron"
import log from "electron-log/main.js"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { CHANNEL } from "./constants"
import { tauriAppIds } from "./identity"
import { getStore } from "./store"

const TAURI_MIGRATED_KEY = "tauriMigrated"
const TAURI_MIGRATED_SOURCES_KEY = "tauriMigrationSources"

// Resolve the directory where Tauri stored its .dat files for the given app identifier.
// Mirrors Tauri's AppLocalData / AppData resolution per OS.
function tauriDir(id: string) {
  switch (process.platform) {
    case "darwin":
      return join(homedir(), "Library", "Application Support", id)
    case "win32":
      return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), id)
    default:
      return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), id)
  }
}

// Migrate a single Tauri .dat file into the corresponding electron-store.
// `opencode.settings.dat` is special: it maps to the `opencode.settings` store
// (the electron-store name without the `.dat` extension). All other .dat files
// keep their full filename as the electron-store name so they match what the
// renderer already passes via IPC (e.g. `"default.dat"`, `"opencode.global.dat"`).
function migrateFile(datPath: string, filename: string) {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(readFileSync(datPath, "utf-8"))
  } catch (err) {
    log.warn("tauri migration: failed to parse", filename, err)
    return
  }

  // opencode.settings.dat → the electron settings store ("opencode.settings").
  // All other .dat files keep their full filename as the store name so they match
  // what the renderer passes via IPC (e.g. "default.dat", "opencode.global.dat").
  const storeName = filename === "opencode.settings.dat" ? "opencode.settings" : filename
  const target = getStore(storeName)
  const migrated: string[] = []
  const skipped: string[] = []

  for (const [key, value] of Object.entries(data)) {
    // Don't overwrite values the user has already set in the Electron app.
    if (target.has(key)) {
      skipped.push(key)
      continue
    }
    target.set(key, value)
    migrated.push(key)
  }

  log.log("tauri migration: migrated", filename, "→", storeName, { migrated, skipped })
}

function migratedSources(store: ReturnType<typeof getStore>) {
  const value = store.get(TAURI_MIGRATED_SOURCES_KEY)
  if (!Array.isArray(value)) return [] as string[]
  return value.filter((id): id is string => typeof id === "string" && id.length > 0)
}

export function migrate() {
  const store = getStore()
  const ids = tauriAppIds(CHANNEL, app.isPackaged)
  const legacyId = ids[1]
  const sources = new Set(migratedSources(store))

  // Old builds only recorded a boolean after migrating the legacy Tauri id.
  // Keep that data readable and only check the new id on the next launch.
  if (store.get(TAURI_MIGRATED_KEY) === true && sources.size === 0) sources.add(legacyId)

  let migrated = false
  for (const id of ids) {
    if (sources.has(id)) {
      log.log("tauri migration: source already done", { id })
      continue
    }

    const dir = tauriDir(id)
    log.log("tauri migration: starting", { dir, id })
    if (!existsSync(dir)) {
      log.log("tauri migration: no tauri data directory found, nothing to migrate", { id })
      continue
    }

    for (const filename of readdirSync(dir)) {
      if (!filename.endsWith(".dat")) continue
      migrateFile(join(dir, filename), filename)
    }

    sources.add(id)
    migrated = true
    log.log("tauri migration: source complete", { id })
  }

  const previousSources = migratedSources(store)
  if (
    migrated ||
    previousSources.length !== sources.size ||
    previousSources.some((id) => !sources.has(id)) ||
    store.get(TAURI_MIGRATED_KEY) !== true
  ) {
    store.set(TAURI_MIGRATED_SOURCES_KEY, [...sources])
    store.set(TAURI_MIGRATED_KEY, true)
  }
}
