#!/usr/bin/env bun

import { readdir } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
// TUI is intentionally excluded until its V2 data layer and project-copy flow are migrated.
const scanRoots = ["packages/app/src", "packages/session-ui/src", "packages/opencode/src"]
const ignoredDirectories = new Set([
  "node_modules",
  "dist",
  "generated",
  "vendor",
  "specs",
  "fixtures",
  "__fixtures__",
  "__snapshots__",
])
const sourceExtensions = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"])
const testFile = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$/

const rules = [
  /\b(?:client|sdk)\s*\??\.\s*v2\b/,
  /["'`]@(?:opencode-ai|crewstation)\/(?:client|protocol)(?:\/[^"'`]*)?["'`]/,
  /\/api\/|["'`]\/api["'`]/,
]

// Account, Snowflake, Codex auth, and ShareNext paths belong to external services, not the local V2 runtime.
const externalApiFiles = new Set([
  "packages/opencode/src/account/account.ts",
  "packages/opencode/src/config/config.ts",
  "packages/opencode/src/provider/provider.ts",
  "packages/opencode/src/plugin/openai/codex.ts",
  "packages/opencode/src/share/share-next.ts",
  "packages/opencode/src/cli/cmd/import.ts",
])

const files = (
  await Promise.all(
    scanRoots.map(async (scanRoot) => {
      const absoluteRoot = path.join(root, scanRoot)
      return (await collect(absoluteRoot)).map((file) => path.relative(root, file).split(path.sep).join("/"))
    }),
  )
)
  .flat()
  .sort()

const hits: string[] = []

for (const file of files) {
  const source = stripComments(await Bun.file(path.join(root, file)).text())
  for (const [index, line] of source.split("\n").entries()) {
    const text = line.trim()
    if (!text) continue
    for (const [ruleIndex, pattern] of rules.entries()) {
      if (ruleIndex === 2 && externalApiFiles.has(file)) continue
      if (!pattern.test(line)) continue
      hits.push(`${file}:${index + 1}: ${text}`)
      break
    }
  }
}

if (hits.length > 0) {
  for (const hit of hits) console.log(hit)
  process.exit(1)
}

console.log(
  `V1 boundary check passed: no raw V2 runtime references in ${files.length} file${files.length === 1 ? "" : "s"}.`,
)

async function collect(directory: string): Promise<string[]> {
  const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
  const files: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name)) continue
      files.push(...(await collect(path.join(directory, entry.name))))
      continue
    }
    if (!entry.isFile()) continue
    if (testFile.test(entry.name)) continue
    if (!sourceExtensions.has(path.extname(entry.name))) continue
    files.push(path.join(directory, entry.name))
  }
  return files
}

type State = "code" | "line" | "block" | "single" | "double" | "template"

function stripComments(source: string) {
  let result = ""
  let state: State = "code"
  let escaped = false
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    const next = source[index + 1]
    if (state === "line") {
      if (char === "\n") {
        state = "code"
        result += char
        continue
      }
      result += " "
      continue
    }
    if (state === "block") {
      if (char === "*" && next === "/") {
        result += "  "
        index++
        state = "code"
        continue
      }
      result += char === "\n" ? "\n" : " "
      continue
    }
    if (state === "single" || state === "double" || state === "template") {
      result += char
      if (escaped) {
        escaped = false
        continue
      }
      if (char === "\\") {
        escaped = true
        continue
      }
      if (
        (state === "single" && char === "'") ||
        (state === "double" && char === '"') ||
        (state === "template" && char === "`")
      ) {
        state = "code"
      }
      continue
    }
    if (char === "/" && next === "/") {
      result += "  "
      index++
      state = "line"
      continue
    }
    if (char === "/" && next === "*") {
      result += "  "
      index++
      state = "block"
      continue
    }
    if (char === "'" || char === '"' || char === "`") {
      state = char === "'" ? "single" : char === '"' ? "double" : "template"
    }
    result += char
  }
  return result
}
