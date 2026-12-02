import { afterEach, describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"

const fixture = path.join(import.meta.dir, "fixture", "global-paths.ts")
const cwd = path.resolve(import.meta.dir, "..")
const roots = ["data", "cache", "config", "state", "tmp"] as const
type Root = (typeof roots)[number]
type Resolved = Record<Root | "home" | "bin" | "log" | "repos", string>

const temps: string[] = []

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

async function tempHome() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "crewstation-global-"))
  temps.push(dir)
  return dir
}

async function seed(base: string, app: string) {
  const dir = path.join(base, app)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

function exists(dir: string) {
  return fs
    .stat(dir)
    .then(() => true)
    .catch(() => false)
}

function childEnv(base: string, overrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    XDG_DATA_HOME: path.join(base, "data"),
    XDG_CACHE_HOME: path.join(base, "cache"),
    XDG_CONFIG_HOME: path.join(base, "config"),
    XDG_STATE_HOME: path.join(base, "state"),
    TMPDIR: path.join(base, "tmp"),
    TMP: path.join(base, "tmp"),
    TEMP: path.join(base, "tmp"),
    CREWSTATION_TEST_HOME: path.join(base, "home"),
    OPENCODE_TEST_HOME: undefined,
    ...overrides,
  }
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key]
  return env as Record<string, string>
}

async function run(base: string, overrides: Record<string, string | undefined> = {}) {
  await Promise.all(roots.map((root) => fs.mkdir(path.join(base, root), { recursive: true })))
  const proc = Bun.spawn([process.execPath, fixture], {
    cwd,
    env: childEnv(base, overrides),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (exitCode !== 0) throw new Error(`global path fixture exited ${exitCode}:\n${stderr}`)
  const line = stdout
    .split(/\r?\n/)
    .filter((item) => item.startsWith("{"))
    .at(-1)
  if (!line) throw new Error(`global path fixture produced no result:\n${stdout}\n${stderr}`)
  return JSON.parse(line) as Resolved
}

describe("global paths", () => {
  test("keeps every legacy root and does not create new directories when only legacy directories exist", async () => {
    const base = await tempHome()
    const legacy = Object.fromEntries(
      await Promise.all(roots.map(async (root) => [root, await seed(path.join(base, root), "opencode")] as const)),
    ) as Record<Root, string>

    const resolved = await run(base)

    expect(resolved.data).toBe(legacy.data)
    expect(resolved.cache).toBe(legacy.cache)
    expect(resolved.config).toBe(legacy.config)
    expect(resolved.state).toBe(legacy.state)
    expect(resolved.tmp).toBe(legacy.tmp)
    expect(resolved.log).toBe(path.join(legacy.data, "log"))
    expect(resolved.repos).toBe(path.join(legacy.data, "repos"))
    expect(resolved.bin).toBe(path.join(legacy.cache, "bin"))

    for (const root of roots) {
      expect(await exists(path.join(base, root, "crewstation"))).toBe(false)
    }
  })

  test("uses new directories when only new directories exist", async () => {
    const base = await tempHome()
    await Promise.all(roots.map((root) => seed(path.join(base, root), "crewstation")))

    const resolved = await run(base)

    for (const root of roots) {
      expect(resolved[root]).toBe(path.join(base, root, "crewstation"))
      expect(await exists(path.join(base, root, "opencode"))).toBe(false)
    }
  })

  test("prefers new directories when both new and legacy directories exist", async () => {
    const base = await tempHome()
    await Promise.all([
      ...roots.map((root) => seed(path.join(base, root), "crewstation")),
      ...roots.map((root) => seed(path.join(base, root), "opencode")),
    ])

    const resolved = await run(base)

    for (const root of roots) {
      expect(resolved[root]).toBe(path.join(base, root, "crewstation"))
      expect(await exists(path.join(base, root, "opencode"))).toBe(true)
    }
  })

  test("resolves each root independently", async () => {
    const base = await tempHome()
    const legacyData = await seed(path.join(base, "data"), "opencode")
    await Promise.all([seed(path.join(base, "cache"), "crewstation"), seed(path.join(base, "cache"), "opencode")])
    const newConfig = await seed(path.join(base, "config"), "crewstation")
    const legacyState = await seed(path.join(base, "state"), "opencode")

    const resolved = await run(base)

    expect(resolved.data).toBe(legacyData)
    expect(resolved.cache).toBe(path.join(base, "cache", "crewstation"))
    expect(resolved.config).toBe(newConfig)
    expect(resolved.state).toBe(legacyState)
    expect(resolved.tmp).toBe(path.join(base, "tmp", "crewstation"))
    expect(resolved.log).toBe(path.join(legacyData, "log"))
    expect(resolved.bin).toBe(path.join(base, "cache", "crewstation", "bin"))

    expect(await exists(path.join(base, "data", "crewstation"))).toBe(false)
    expect(await exists(path.join(base, "state", "crewstation"))).toBe(false)
  })

  test("falls back to new directories and creates them when none exist", async () => {
    const base = await tempHome()
    const resolved = await run(base)

    for (const root of roots) {
      expect(resolved[root]).toBe(path.join(base, root, "crewstation"))
      expect(await exists(path.join(base, root, "crewstation"))).toBe(true)
      expect(await exists(path.join(base, root, "opencode"))).toBe(false)
    }
    expect(await exists(resolved.log)).toBe(true)
    expect(await exists(resolved.repos)).toBe(true)
    expect(await exists(resolved.bin)).toBe(true)
  })

  test("prefers CREWSTATION_TEST_HOME and falls back to OPENCODE_TEST_HOME", async () => {
    const base = await tempHome()
    const current = path.join(base, "current-home")
    const legacy = path.join(base, "legacy-home")

    expect((await run(base, { CREWSTATION_TEST_HOME: current, OPENCODE_TEST_HOME: legacy })).home).toBe(current)
    expect((await run(base, { CREWSTATION_TEST_HOME: undefined, OPENCODE_TEST_HOME: legacy })).home).toBe(legacy)
  })
})
