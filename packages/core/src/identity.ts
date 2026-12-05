import { Config } from "effect"

const current = "CREWSTATION"
const legacy = "OPENCODE"

export function envKey(input: string) {
  const prefix = [`${current}_`, `${legacy}_`].find((item) => input.startsWith(item))
  return prefix ? input.slice(prefix.length) : input
}

export function envNames(input: string) {
  const key = envKey(input)
  return [`${current}_${key}`, `${legacy}_${key}`] as const
}

export function env(input: string) {
  const [currentName, legacyName] = envNames(input)
  return process.env[currentName] ?? process.env[legacyName]
}

export function truthy(input: string) {
  const value = env(input)?.toLowerCase()
  return value === "true" || value === "1"
}

export function enabledByExperimental(input: string) {
  return env(input) === undefined ? truthy("EXPERIMENTAL") : truthy(input)
}

// Lowest to highest priority. CrewStation names override legacy OpenCode names,
// and .jsonc overrides .json inside each family.
export const configFiles = ["crewstation.json", "crewstation.jsonc"]
export const globalConfigFiles = ["crewstation.json", "crewstation.jsonc"]
// Highest priority first. Used when only one existing file should be selected.
export const configSearchFiles = [...configFiles].reverse()
export const configDirectories = [".crewstation"]

export function isConfigDirectory(input: string) {
  return configDirectories.includes(input)
}

function withLegacyFallback<T>(input: string, read: (name: string) => Config.Config<T>) {
  const [currentName, legacyName] = envNames(input)
  return read(currentName).pipe(Config.orElse(() => read(legacyName)))
}

export const config = {
  string: (input: string) => withLegacyFallback(input, Config.string),
  boolean: (input: string) => withLegacyFallback(input, Config.boolean),
  number: (input: string) => withLegacyFallback(input, Config.number),
}

export * as Identity from "./identity"
