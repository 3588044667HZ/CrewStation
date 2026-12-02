import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  LEGACY_USER_DATA_MIGRATION_MARKER,
  configureLegacyUserData,
  migrateLegacyUserData,
  readLegacyUserDataMigrationMarker,
  resolveDraftDatabasePath,
  resolveStoreCwd,
  resolveWindowStatePath,
} from "./legacy-user-data"

const roots: string[] = []

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "crewstation-user-data-"))
  roots.push(root)
  const legacy = join(root, "ai.opencode.desktop.dev")
  const current = join(root, "ai.crewstation.desktop.dev")
  mkdirSync(legacy)
  return { root, legacy, current }
}

function write(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

afterEach(() => {
  configureLegacyUserData([])
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("legacy user data migration", () => {
  test("copies stores, window state, drafts, updater id, and never deletes the source", () => {
    const app = fixture()
    const files = [
      "opencode.settings",
      "opencode.updater",
      "opencode.global.dat",
      "opencode.window.abc.dat",
      "opencode.workspace.demo.dat",
      "window-state-abc.json",
      "drafts.sqlite",
      "drafts.sqlite-wal",
      "drafts.sqlite-shm",
      ".updaterId",
    ]
    for (const file of files) write(join(app.legacy, file), `legacy:${file}`)
    mkdirSync(join(app.legacy, "Cache"), { recursive: true })
    write(join(app.legacy, "Cache", "data_0"), "cache")
    write(join(app.legacy, "Preferences"), "prefs")

    const result = migrateLegacyUserData({ current: app.current, legacy: [app.legacy] })

    expect(result.failed).toEqual([])
    expect(result.copied.sort()).toEqual([...files].sort())
    for (const file of files) {
      expect(readFileSync(join(app.current, file), "utf8")).toBe(`legacy:${file}`)
      expect(readFileSync(join(app.legacy, file), "utf8")).toBe(`legacy:${file}`)
    }
    expect(existsSync(join(app.current, "Cache"))).toBe(false)
    expect(existsSync(join(app.current, "Preferences"))).toBe(false)
    expect(result.marker).toBe(join(app.current, LEGACY_USER_DATA_MIGRATION_MARKER))
    expect(readLegacyUserDataMigrationMarker(app.current)).toMatchObject({
      version: 1,
      sources: [app.legacy],
      failed: [],
    })
  })

  test("does not create the new profile before a legacy profile exists", () => {
    const app = fixture()
    const result = migrateLegacyUserData({ current: app.current, legacy: [join(app.root, "missing")] })

    expect(existsSync(app.current)).toBe(false)
    expect(result.copied).toEqual([])
    expect(result.marker).toBeUndefined()
  })

  test("never overwrites data already written under the new app id", () => {
    const app = fixture()
    write(join(app.legacy, "opencode.settings"), "legacy")
    write(join(app.current, "opencode.settings"), "current")

    const result = migrateLegacyUserData({ current: app.current, legacy: [app.legacy] })

    expect(result.skipped).toEqual(["opencode.settings"])
    expect(readFileSync(join(app.current, "opencode.settings"), "utf8")).toBe("current")
    expect(readFileSync(join(app.legacy, "opencode.settings"), "utf8")).toBe("legacy")
  })

  test("resolves a missing store through the legacy fallback", () => {
    const app = fixture()
    write(join(app.legacy, "opencode.updater"), '{"ready":{"version":"1.2.3"}}')

    expect(resolveStoreCwd(app.current, "opencode.updater", [app.legacy])).toBe(app.current)
    expect(readFileSync(join(app.current, "opencode.updater"), "utf8")).toBe('{"ready":{"version":"1.2.3"}}')
    expect(readFileSync(join(app.legacy, "opencode.updater"), "utf8")).toBe('{"ready":{"version":"1.2.3"}}')
  })

  test("keeps the legacy draft database when copying is unsafe", () => {
    const app = fixture()
    write(join(app.legacy, "drafts.sqlite"), "legacy-drafts")
    mkdirSync(join(app.current, "drafts.sqlite"), { recursive: true })

    expect(resolveDraftDatabasePath(app.current, [app.legacy])).toBe(join(app.legacy, "drafts.sqlite"))
    expect(statSync(join(app.current, "drafts.sqlite")).isDirectory()).toBe(true)
    expect(readFileSync(join(app.legacy, "drafts.sqlite"), "utf8")).toBe("legacy-drafts")
  })

  test("keeps legacy window state readable when copying is unsafe", () => {
    const app = fixture()
    write(join(app.legacy, "window-state-abc.json"), "legacy-window")
    mkdirSync(join(app.current, "window-state-abc.json"), { recursive: true })

    expect(resolveWindowStatePath(app.current, "abc", [app.legacy])).toBe(join(app.legacy, "window-state-abc.json"))
    expect(readFileSync(join(app.legacy, "window-state-abc.json"), "utf8")).toBe("legacy-window")
  })
})