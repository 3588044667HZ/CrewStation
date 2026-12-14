import { describe, expect, test } from "bun:test"
import { ContextBudget } from "../../src/session/context-budget"

describe("session.context-budget", () => {
  test("keeps content within budget unchanged", () => {
    expect(ContextBudget.truncateSection("hello", 10, "instructions")).toBe("hello")
  })

  test("truncates long content with a source marker", () => {
    const content = "a".repeat(200)
    const output = ContextBudget.truncateSection(content, 120, "instructions")

    expect(output.length).toBe(120)
    expect(output).toContain("[... instructions context truncated:")
    expect(output).toContain("chars omitted ...]")
    expect(output.startsWith("a")).toBe(true)
    expect(output.endsWith("a")).toBe(true)
  })

  test("assembles only present sections in order", () => {
    const output = ContextBudget.assemble([
      { id: "environment", content: "env", maxChars: 10 },
      { id: "instructions", content: undefined, maxChars: 10 },
      { id: "skills", content: "skills", maxChars: 10 },
    ])

    expect(output).toEqual(["env", "skills"])
  })

  test("uses the smaller of 2% context and 10k tokens for skills", () => {
    expect(ContextBudget.skillsBudget({ limit: { context: 100_000 } })).toBe(8_000)
    expect(ContextBudget.skillsBudget({ limit: { context: 1_000_000 } })).toBe(40_000)
    expect(ContextBudget.skillsBudget({ limit: { context: 0 } })).toBe(40_000)
  })

  test("orders stable sections before dynamic sections", () => {
    const output = ContextBudget.assembleSections([
      { id: "environment", content: "env", stability: "turn", priority: 10, maxChars: 100 },
      { id: "instructions", content: "instructions", stability: "session", priority: 10, maxChars: 100 },
      { id: "system", content: "system", stability: "static", priority: 10, maxChars: 100 },
    ])

    expect(output).toEqual(["system", "instructions", "env"])
  })

  test("allocates the total budget by priority while preserving section order", () => {
    const output = ContextBudget.assembleSections(
      [
        { id: "low", content: "l".repeat(200), stability: "turn", priority: 1, maxChars: 200 },
        { id: "high", content: "h".repeat(100), stability: "session", priority: 100, maxChars: 200 },
      ],
      150,
    )

    expect(output[0]).toBe("h".repeat(100))
    expect(output[1]?.length).toBe(50)
  })

  test("returns an empty section when its allocation is zero", () => {
    expect(ContextBudget.truncateSection("content", 0, "instructions")).toBe("")
  })

  test("caps the total system context by model context", () => {
    expect(ContextBudget.totalBudget({ limit: { context: 32_000 } })).toBe(19_200)
    expect(ContextBudget.totalBudget({ limit: { context: 1_000_000 } })).toBe(160_000)
    expect(ContextBudget.totalBudget({ limit: { context: 0 } })).toBe(160_000)
  })

  test("applies boost multiplier and max chars", () => {
    expect(
      ContextBudget.totalBudget(
        { limit: { context: 1_000_000 } },
        { enabled: true, context_multiplier: 2, context_max_chars: 320_000 },
      ),
    ).toBe(320_000)
  })

  test("scales section limits with the boost multiplier", () => {
    const output = ContextBudget.assembleSections(
      [
        {
          id: "instructions",
          content: "x".repeat(200),
          stability: "session",
          priority: 10,
          maxChars: 100,
        },
      ],
      200,
      2,
    )
    expect(output[0]).toBe("x".repeat(200))
  })
})
