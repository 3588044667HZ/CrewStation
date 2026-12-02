import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

// Legacy desktop profiles live in a sibling `ai.opencode.desktop[.channel]`
// directory. A full profile copy is unsafe because Electron owns lock files,
// caches, cookies, and LevelDB directories that must not be transplanted while
// the new app starts. Migrate only deterministic user-facing state instead:
// Electron stores, window state, drafts, updater bookkeeping, and Tauri-derived
// `.dat` files. Source files are never deleted or rewritten.
export const LEGACY_USER_DATA_MIGRATION_MARKER = ".crewstation-user-data-migration.json"
const LEGACY_USER_DATA_MIGRATION_VERSION = 1

const DRAFT_FILES = ["drafts.sqlite", "drafts.sqlite-wal", "drafts.sqlite-shm"] as const
const DRAFT_FILE_SET = new Set<string>(DRAFT_FILES)
const UPDATER_ID = ".updaterId"

let legacyUserData: string[] = []

export type LegacyUserDataMigration = {
  current: string
  sources: string[]
  copied: string[]
  skipped: string[]
  failed: { name: string; error: string }[]
  marker?: string
}

export function configureLegacyUserData(paths: readonly string[]) {
  legacyUserData = [...new Set(paths.filter((path) => path.length > 0))]
}

export function legacyUserDataPaths() {
  return legacyUserData
}

function isFile(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true
  } catch {
    return false
  }
}

function isDirectory(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
  } catch {
    return false
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function errorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined
}

// Stores keep their legacy names inside the migrated userData directory, so
// this predicate deliberately mirrors `store-keys.ts` and the renderer store
// names instead of introducing aliases that could split profiles.
export function isLegacyStoreFile(name: string) {
  if (name === "opencode.settings" || name === "opencode.updater") return true
  return name.endsWith(".dat")
}

function isLegacyUserDataFile(name: string) {
  if (isLegacyStoreFile(name)) return true
  if (DRAFT_FILE_SET.has(name)) return true
  if (name === UPDATER_ID) return true
  return /^window-state-.+\.json$/.test(name)
}

function copyIfMissing(source: string, target: string) {
  if (existsSync(target)) return "skipped" as const
  try {
    copyFileSync(source, target, constants.COPYFILE_EXCL)
    return "copied" as const
  } catch (error) {
    if (errorCode(error) === "EEXIST") return "skipped" as const
    throw error
  }
}

export function migrateLegacyUserData(input: { current: string; legacy: readonly string[] }): LegacyUserDataMigration {
  const sources = [...new Set(input.legacy)].filter((path) => path.length > 0 && path !== input.current)
  const result: LegacyUserDataMigration = {
    current: input.current,
    sources,
    copied: [],
    skipped: [],
    failed: [],
  }
  // Check the legacy directories before creating anything under the new app
  // id. A fresh install must not leave an empty profile behind while legacy
  // data still exists.
  const directories = sources.filter(isDirectory)
  if (directories.length === 0) return result

  mkdirSync(input.current, { recursive: true })
  for (const source of directories) {
    let entries
    try {
      entries = readdirSync(source, { withFileTypes: true })
    } catch (error) {
      result.failed.push({ name: source, error: errorMessage(error) })
      continue
    }
    for (const entry of entries) {
      if (!entry.isFile() || !isLegacyUserDataFile(entry.name)) continue
      try {
        const outcome = copyIfMissing(join(source, entry.name), join(input.current, entry.name))
        if (outcome === "copied") result.copied.push(entry.name)
        else result.skipped.push(entry.name)
      } catch (error) {
        result.failed.push({ name: entry.name, error: errorMessage(error) })
      }
    }
  }

  const marker = join(input.current, LEGACY_USER_DATA_MIGRATION_MARKER)
  try {
    writeFileSync(
      marker,
      JSON.stringify(
        {
          version: LEGACY_USER_DATA_MIGRATION_VERSION,
          migratedAt: new Date().toISOString(),
          sources: result.sources,
          copied: result.copied,
          skipped: result.skipped,
          failed: result.failed,
        },
        null,
        2,
      ),
    )
    result.marker = marker
  } catch (error) {
    result.failed.push({ name: LEGACY_USER_DATA_MIGRATION_MARKER, error: errorMessage(error) })
  }

  return result
}

// Per-file fallback for stores. If the target cannot be copied, opening the
// first legacy store directory keeps the profile readable instead of silently
// creating an empty store under the new app id.
export function resolveStoreCwd(current: string, name: string, legacy: readonly string[] = legacyUserData) {
  if (!isLegacyStoreFile(name)) return current
  const target = join(current, name)
  if (isFile(target)) return current
  for (const source of legacy) {
    if (source === current) continue
    const file = join(source, name)
    if (!isFile(file)) continue
    try {
      mkdirSync(current, { recursive: true })
      copyFileSync(file, target, constants.COPYFILE_EXCL)
      return current
    } catch (error) {
      if (errorCode(error) === "EEXIST") return current
      return source
    }
  }
  return current
}

// Deterministic fallback for single-file state that Electron does not model as
// an electron-store (window positions). Prefer the migrated copy; if copying
// fails, keep using the legacy file so window state remains readable.
export function resolveLegacyFile(
  current: string,
  name: string,
  input: { siblings?: readonly string[]; legacy?: readonly string[] } = {},
) {
  const target = join(current, name)
  if (isFile(target)) return target
  for (const source of input.legacy ?? legacyUserData) {
    if (source === current) continue
    const file = join(source, name)
    if (!isFile(file)) continue
    const created: string[] = []
    try {
      mkdirSync(current, { recursive: true })
      copyFileSync(file, target, constants.COPYFILE_EXCL)
      created.push(target)
    } catch (error) {
      if (errorCode(error) === "EEXIST") return target
      return file
    }
    try {
      for (const sibling of input.siblings ?? []) {
        const sourceSibling = join(source, sibling)
        const targetSibling = join(current, sibling)
        if (!isFile(sourceSibling) || existsSync(targetSibling)) continue
        copyFileSync(sourceSibling, targetSibling, constants.COPYFILE_EXCL)
        created.push(targetSibling)
      }
    } catch {
      // Do not leave a partially migrated SQLite database behind. The legacy
      // file remains fully readable and writes stay there until a later launch
      // can migrate it atomically.
      created.forEach((path) => rmSync(path, { force: true }))
      return file
    }
    return target
  }
  return target
}

export function resolveDraftDatabasePath(current: string, legacy: readonly string[] = legacyUserData) {
  return resolveLegacyFile(current, "drafts.sqlite", {
    siblings: ["drafts.sqlite-wal", "drafts.sqlite-shm"],
    legacy,
  })
}

export function resolveWindowStatePath(current: string, id: string, legacy: readonly string[] = legacyUserData) {
  const safe = id.replace(/[^a-zA-Z0-9._-]/g, "-")
  return resolveLegacyFile(current, `window-state-${safe}.json`, { legacy })
}

export function readLegacyUserDataMigrationMarker(current: string) {
  try {
    return JSON.parse(readFileSync(join(current, LEGACY_USER_DATA_MIGRATION_MARKER), "utf8")) as unknown
  } catch {
    return undefined
  }
}