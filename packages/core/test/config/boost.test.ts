import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { ConfigV1 } from "@crewstation/core/v1/config/config"

const decode = Schema.decodeUnknownSync(ConfigV1.Info)

describe("boost config schema", () => {
  test("accepts boost overrides", () => {
    const config = decode({
      experimental: {
        boost: {
          enabled: true,
          output_tokens: 64_000,
          output_headroom_tokens: 8_000,
          context_multiplier: 1.5,
          context_max_chars: 240_000,
          tool_output_multiplier: 2,
          compaction_reserve_tokens: 32_000,
          preserve_recent_tokens: 30_000,
        },
      },
    })

    expect(config.experimental?.boost).toMatchObject({
      enabled: true,
      output_tokens: 64_000,
      context_multiplier: 1.5,
    })
  })

  test("rejects multipliers outside the supported range", () => {
    expect(() => decode({ experimental: { boost: { context_multiplier: 9 } } })).toThrow()
    expect(() => decode({ experimental: { boost: { tool_output_multiplier: 0.5 } } })).toThrow()
  })
})
