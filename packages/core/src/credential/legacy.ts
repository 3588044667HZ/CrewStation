export * as LegacyCredential from "./legacy"

import path from "node:path"
import { readFile } from "node:fs/promises"
import { Effect } from "effect"
import { Global } from "../global"

/** Reads provider API keys from the V1 auth.json for V2 compatibility. */
export const key = Effect.fn("LegacyCredential.key")(function* (providerID: string, data = Global.Path.data) {
  return yield* Effect.promise(async () => {
    const text = await readFile(path.join(data, "auth.json"), "utf8").catch(() => undefined)
    if (!text) return undefined
    const parsed: unknown = JSON.parse(text, (_, value) => value)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined
    const entry = (parsed as Record<string, unknown>)[providerID]
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined
    const value = entry as Record<string, unknown>
    if (value.type !== "api" || typeof value.key !== "string") return undefined
    return value.key
  }).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
})
