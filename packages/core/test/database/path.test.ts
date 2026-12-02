import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { databaseFilename, resolveDatabasePath } from "../../src/database/database"

const dirs: string[] = []
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "crewstation-db-"))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("database path separation", () => {
  test("uses the CrewStation filename even when a legacy database exists", () => {
    const dir = temp()
    writeFileSync(join(dir, "opencode-local.db"), "legacy-data")
    expect(resolveDatabasePath({ dataDir: dir, channel: "local" })).toBe(join(dir, "crewstation-local.db"))
    expect(existsSync(join(dir, "crewstation-local.db"))).toBe(false)
    expect(readFileSync(join(dir, "opencode-local.db"), "utf8")).toBe("legacy-data")
  })

  test("uses the CrewStation filename for released channels", () => {
    expect(databaseFilename("prod", false)).toBe("crewstation.db")
    expect(databaseFilename("local", false)).toBe("crewstation-local.db")
    expect(databaseFilename("local", true)).toBe("crewstation.db")
  })

  test("honors explicit relative, absolute, and memory paths", () => {
    const dir = temp()
    expect(resolveDatabasePath({ dataDir: dir, channel: "local", explicit: "custom.db" })).toBe(join(dir, "custom.db"))
    expect(resolveDatabasePath({ dataDir: dir, channel: "local", explicit: ":memory:" })).toBe(":memory:")
    expect(resolveDatabasePath({ dataDir: dir, channel: "local", explicit: join(dir, "absolute.db") })).toBe(
      join(dir, "absolute.db"),
    )
  })
})
