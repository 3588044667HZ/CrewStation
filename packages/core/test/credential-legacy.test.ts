import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { LegacyCredential } from "@opencode-ai/core/credential/legacy"

const run = (providerID: string, dir: string) => Effect.runPromise(LegacyCredential.key(providerID, dir))

describe("LegacyCredential", () => {
  test("reads an API key from the V1 auth file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "opencode-legacy-auth-"))
    try {
      await writeFile(
        path.join(dir, "auth.json"),
        JSON.stringify({
          deepseek: { type: "api", key: "secret" },
          oauth: { type: "oauth", access: "token" },
        }),
      )

      expect(await run("deepseek", dir)).toBe("secret")
      expect(await run("oauth", dir)).toBeUndefined()
      expect(await run("missing", dir)).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("ignores a missing or malformed auth file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "opencode-legacy-auth-"))
    try {
      expect(await run("deepseek", dir)).toBeUndefined()
      await writeFile(path.join(dir, "auth.json"), "{not-json")
      expect(await run("deepseek", dir)).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
