import { describe, expect, test } from "bun:test"
import path from "node:path"
import { normalizeEmbeddedUI } from "@/server/shared/ui"

describe("embedded Web UI manifest", () => {
  test("treats an empty or index-less manifest as unavailable", () => {
    expect(normalizeEmbeddedUI(null)).toBeNull()
    expect(normalizeEmbeddedUI({})).toBeNull()
    expect(normalizeEmbeddedUI({ "assets/app.js": "./web-ui/app.js" })).toBeNull()
  })

  test("resolves bundle-relative assets next to the server module", () => {
    const absolute = path.resolve(import.meta.dir, "font.woff2")
    const ui = normalizeEmbeddedUI({
      "index.html": "./web-ui/index-abc.html",
      "assets/app.js": "./web-ui/app.js",
      [absolute]: absolute,
    })

    expect(ui).not.toBeNull()
    expect(path.isAbsolute(ui!["index.html"])).toBe(true)
    expect(ui!["index.html"].endsWith(path.join("web-ui", "index-abc.html"))).toBe(true)
    expect(path.isAbsolute(ui!["assets/app.js"])).toBe(true)
    expect(ui!["assets/app.js"].endsWith(path.join("web-ui", "app.js"))).toBe(true)
    expect(ui![absolute]).toBe(absolute)
  })
})
