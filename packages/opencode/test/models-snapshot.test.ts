import { afterEach, describe, expect, test } from "bun:test"
import { rmSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { loadModelSnapshot } from "../script/models-snapshot"

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe("model snapshot generator", () => {
  test("loads a snapshot and applies declarative hooks", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "models-snapshot-"))
    directories.push(root)
    const source = path.join(root, "source.json")
    const hooks = path.join(root, "hooks.json")
    const output = path.join(root, "out.json")
    await fs.writeFile(
      source,
      JSON.stringify({
        deepseek: {
          id: "deepseek",
          name: "DeepSeek",
          models: {
            "deepseek-flash": { id: "deepseek-flash", name: "Old Flash", tool_call: true },
            removed: { id: "removed", name: "Removed" },
          },
        },
      }),
    )
    await fs.writeFile(
      hooks,
      JSON.stringify({
        rename: [{ provider: "deepseek", model: "deepseek-flash", name: "DeepSeek V4.1 Flash 1214" }],
        patch: [{ provider: "deepseek", model: "deepseek-flash", patch: { release_date: "2026-12-14" } }],
        remove: [{ provider: "deepseek", model: "removed" }],
        add: [
          {
            provider: "deepseek",
            model: { id: "local-model", name: "Local Model", tool_call: true },
          },
        ],
      }),
    )

    const result = await loadModelSnapshot({
      cwd: root,
      path: source,
      hooksPath: hooks,
      outputPath: output,
      quiet: true,
    })

    expect(result.parsed.deepseek?.models?.["deepseek-flash"]?.name).toBe("DeepSeek V4.1 Flash 1214")
    expect(result.parsed.deepseek?.models?.["deepseek-flash"]?.release_date).toBe("2026-12-14")
    expect(result.parsed.deepseek?.models?.removed).toBeUndefined()
    expect(result.parsed.deepseek?.models?.["local-model"]).toBeDefined()
    expect(result.manifest.appliedHooks).toEqual({ remove: 1, add: 1, rename: 1, patch: 1 })
    expect(result.manifest.sha256).toHaveLength(64)
    expect(await Bun.file(`${output}.manifest.json`).exists()).toBe(true)
  })
})
