import { describe, expect, test } from "bun:test"
import { directoryKey, normalizeProviderList } from "./utils"

describe("normalizeProviderList", () => {
  test("filters deprecated models from the legacy provider catalog", () => {
    const result = normalizeProviderList({
      all: [
        {
          id: "openai",
          name: "OpenAI",
          env: [],
          models: {
            "gpt-5": { id: "gpt-5", name: "GPT-5", status: "active" },
            "gpt-old": { id: "gpt-old", name: "GPT Old", status: "deprecated" },
          },
        },
      ],
      connected: ["openai"],
      default: { openai: "gpt-5" },
    } as never)

    expect(result.connected).toEqual(["openai"])
    expect(result.all.get("openai")?.models["gpt-old"]).toBeUndefined()
    expect(result.all.get("openai")?.models["gpt-5"]).toBeDefined()
  })
})

describe("directoryKey", () => {
  test("normalizes slashes", () => {
    expect(String(directoryKey("C:\\Repos\\sst\\opencode"))).toBe("C:/Repos/sst/opencode")
    expect(String(directoryKey("C:/Repos/sst/opencode"))).toBe("C:/Repos/sst/opencode")
  })

  test("preserves backslashes in posix paths", () => {
    expect(String(directoryKey("/tmp/foo\\bar"))).toBe("/tmp/foo\\bar")
  })

  test("trims trailing slashes without breaking roots", () => {
    expect(String(directoryKey("C:/Repos/sst/opencode/"))).toBe("C:/Repos/sst/opencode")
    expect(String(directoryKey("C:/"))).toBe("C:/")
    expect(String(directoryKey("/"))).toBe("/")
  })
})
