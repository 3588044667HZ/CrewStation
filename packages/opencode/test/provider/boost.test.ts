import { describe, expect, test } from "bun:test"
import type { Provider } from "../../src/provider/provider"
import { ProviderTransform } from "../../src/provider/transform"

const model = (output: number) => ({ limit: { output } }) as unknown as Provider.Model

describe("ProviderTransform.maxOutputTokens boost", () => {
  test("keeps the default cap when boost is disabled", () => {
    expect(ProviderTransform.maxOutputTokens(model(100_000), 32_000)).toBe(32_000)
    expect(ProviderTransform.maxOutputTokens(model(100_000), 32_000, { enabled: false, output_tokens: 64_000 })).toBe(
      32_000,
    )
  })

  test("applies output budget and visible headroom", () => {
    expect(
      ProviderTransform.maxOutputTokens(model(100_000), 32_000, {
        enabled: true,
        output_tokens: 64_000,
        output_headroom_tokens: 8_000,
      }),
    ).toBe(72_000)
  })

  test("clamps to the model output limit", () => {
    expect(
      ProviderTransform.maxOutputTokens(model(50_000), 32_000, {
        enabled: true,
        output_tokens: 64_000,
        output_headroom_tokens: 8_000,
      }),
    ).toBe(50_000)
  })
})
