import { describe, expect, test } from "bun:test"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const dir = dirname(fileURLToPath(import.meta.url))

describe("app LAN boundary", () => {
  test("remote project discovery does not call the desktop cockpit endpoint", async () => {
    const source = await Bun.file(join(dir, "global.tsx")).text()
    expect(source).not.toContain("/__cockpit/projects")
    expect(source).not.toContain("loadLanProjects")
  })
})
