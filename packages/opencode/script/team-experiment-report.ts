#!/usr/bin/env bun
import { readFile } from "node:fs/promises"
import { eventsFile, summarize } from "../src/session/team-experiment"

const file = process.argv[2] ?? eventsFile()
let text: string
try {
  text = await readFile(file, "utf8")
} catch {
  console.error(`No team experiment log found at ${file}`)
  process.exit(1)
}

const events = text
  .split(/\r?\n/)
  .filter((line) => line.trim())
  .flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line)
      return isEvent(value) ? [value] : []
    } catch {
      return []
    }
  })

console.log(JSON.stringify(summarize(events), null, 2))

function isEvent(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
