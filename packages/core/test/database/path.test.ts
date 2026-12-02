import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { databaseFilename, migrateLegacyDatabase, resolveDatabasePath } from "../../src/database/database"

const dirs: string[] = []
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "crewstation-db-"))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("database path migration", () => {
  test("uses the CrewStation filename when no legacy database exists", () => {
    const dir = temp()
    expect(resolveDatabasePath({ dataDir: dir, channel: "local" })).toBe(join(dir, "crewstation-local.db"))
  })

  test("copies a quiescent legacy database and keeps the source", () => {
    const dir = temp()
    const legacy = join(dir, "opencode-local.db")
    writeFileSync(legacy, "legacy-data")
    const resolved = resolveDatabasePath({ dataDir: dir, channel: "local" })
    expect(resolved).toBe(join(dir, "crewstation-local.db"))
    expect(readFileSync(resolved, "utf8")).toBe("legacy-data")
    expect(readFileSync(legacy, "utf8")).toBe("legacy-data")
  })

  test("does not copy a legacy database with a live WAL", () => {
    const dir = temp()
    writeFileSync(join(dir, "opencode-local.db"), "legacy-data")
    writeFileSync(join(dir, "opencode-local.db-wal"), "wal")
    expect(resolveDatabasePath({ dataDir: dir, channel: "local" })).toBe(join(dir, "opencode-local.db"))
  })

  test("never overwrites an existing CrewStation database", () => {
    const dir = temp()
    writeFileSync(join(dir, "opencode-local.db"), "legacy")
    writeFileSync(join(dir, "crewstation-local.db"), "current")
    expect(resolveDatabasePath({ dataDir: dir, channel: "local" })).toBe(join(dir, "crewstation-local.db"))
    expect(readFileSync(join(dir, "crewstation-local.db"), "utf8")).toBe("current")
  })

  test("does not copy a database above the automatic migration limit", () => {
    const dir = temp()
    const legacy = join(dir, "opencode-local.db")
    const current = join(dir, "crewstation-local.db")
    writeFileSync(legacy, "larger-than-limit")
    expect(migrateLegacyDatabase(current, legacy, 4)).toBe(legacy)
    expect(existsSync(current)).toBe(false)
  })

  test("uses the legacy filename for released channels", () => {
    expect(databaseFilename("prod", false)).toEqual({ current: "crewstation.db", legacy: "opencode.db" })
    expect(databaseFilename("local", false)).toEqual({
      current: "crewstation-local.db",
      legacy: "opencode-local.db",
    })
  })

  test("honors explicit relative and absolute paths", () => {
    const dir = temp()
    expect(resolveDatabasePath({ dataDir: dir, channel: "local", explicit: "custom.db" })).toBe(join(dir, "custom.db"))
    expect(resolveDatabasePath({ dataDir: dir, channel: "local", explicit: ":memory:" })).toBe(":memory:")
  })
})
