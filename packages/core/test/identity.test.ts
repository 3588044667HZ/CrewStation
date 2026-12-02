import { afterEach, describe, expect, test } from "bun:test"
import { ConfigProvider, Effect } from "effect"
import { Identity } from "@crewstation/core/identity"

const originals = new Map<string, string | undefined>()

function setEnv(name: string, value: string | undefined) {
  if (!originals.has(name)) originals.set(name, process.env[name])
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

function readString(env: Record<string, unknown>) {
  return Effect.runPromise(
    Identity.config.string("VALUE").pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))),
  )
}

function readBoolean(env: Record<string, unknown>) {
  return Effect.runPromise(
    Identity.config.boolean("FLAG").pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))),
  )
}

afterEach(() => {
  for (const [name, value] of originals) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  originals.clear()
})

describe("Identity env", () => {
  test("prefers CREWSTATION and falls back to OPENCODE", () => {
    setEnv("CREWSTATION_SERVER_PASSWORD", "current")
    setEnv("OPENCODE_SERVER_PASSWORD", "legacy")
    expect(Identity.env("SERVER_PASSWORD")).toBe("current")
    expect(Identity.env("OPENCODE_SERVER_PASSWORD")).toBe("current")

    setEnv("CREWSTATION_SERVER_PASSWORD", undefined)
    expect(Identity.env("SERVER_PASSWORD")).toBe("legacy")

    setEnv("OPENCODE_SERVER_PASSWORD", undefined)
    expect(Identity.env("SERVER_PASSWORD")).toBeUndefined()
  })

  test("maps both prefixes to the same env names", () => {
    expect(Identity.envNames("SERVER_PASSWORD")).toEqual(["CREWSTATION_SERVER_PASSWORD", "OPENCODE_SERVER_PASSWORD"])
    expect(Identity.envNames("OPENCODE_SERVER_PASSWORD")).toEqual([
      "CREWSTATION_SERVER_PASSWORD",
      "OPENCODE_SERVER_PASSWORD",
    ])
    expect(Identity.envNames("CREWSTATION_SERVER_PASSWORD")).toEqual([
      "CREWSTATION_SERVER_PASSWORD",
      "OPENCODE_SERVER_PASSWORD",
    ])
  })

  test("new truthy values win and legacy-only values still parse", () => {
    setEnv("CREWSTATION_FLAG", "false")
    setEnv("OPENCODE_FLAG", "true")
    expect(Identity.truthy("FLAG")).toBe(false)

    setEnv("CREWSTATION_FLAG", undefined)
    expect(Identity.truthy("FLAG")).toBe(true)
  })

  test("experimental umbrella falls back to the legacy variable", () => {
    setEnv("CREWSTATION_EXPERIMENTAL", undefined)
    setEnv("OPENCODE_EXPERIMENTAL", "true")
    setEnv("CREWSTATION_FEATURE", undefined)
    setEnv("OPENCODE_FEATURE", undefined)
    expect(Identity.enabledByExperimental("FEATURE")).toBe(true)

    setEnv("CREWSTATION_EXPERIMENTAL", "false")
    expect(Identity.enabledByExperimental("FEATURE")).toBe(false)
  })
})

describe("Identity config", () => {
  test("reads legacy-only, new-only, and new-over-legacy values", async () => {
    expect(await readString({ OPENCODE_VALUE: "legacy" })).toBe("legacy")
    expect(await readString({ CREWSTATION_VALUE: "current" })).toBe("current")
    expect(await readString({ CREWSTATION_VALUE: "current", OPENCODE_VALUE: "legacy" })).toBe("current")
  })

  test("boolean flags use the same precedence", async () => {
    expect(await readBoolean({ OPENCODE_FLAG: "true" })).toBe(true)
    expect(await readBoolean({ CREWSTATION_FLAG: "false", OPENCODE_FLAG: "true" })).toBe(false)
  })

  test("config discovery lists new names before legacy names", () => {
    expect(Identity.configFiles).toEqual(["opencode.json", "opencode.jsonc", "crewstation.json", "crewstation.jsonc"])
    expect(Identity.configSearchFiles).toEqual([
      "crewstation.jsonc",
      "crewstation.json",
      "opencode.jsonc",
      "opencode.json",
    ])
    expect(Identity.configDirectories).toEqual([".crewstation", ".opencode"])
  })
})
