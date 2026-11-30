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
})
