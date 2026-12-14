export * as ConfigBoostV1 from "./boost"

import { Schema } from "effect"
import { NonNegativeInt, PositiveInt } from "../../schema"

const Multiplier = Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 8 })).annotate({
  description: "Multiplier between 1 and 8",
})

/**
 * Opt-in overrides for runtime safety limits. All fields are ignored unless
 * `enabled` is true. Values are still clamped to the active model/provider
 * limits; this is a boost, not a way to exceed the model context window.
 */
export const Info = Schema.Struct({
  enabled: Schema.optional(Schema.Boolean),
  output_tokens: Schema.optional(PositiveInt).annotate({
    description: "Per-turn total output budget (reasoning + visible text), before model limits",
  }),
  output_headroom_tokens: Schema.optional(NonNegativeInt).annotate({
    description: "Extra output budget added on top of output_tokens for visible text",
  }),
  context_multiplier: Schema.optional(Multiplier).annotate({
    description: "Scale system prompt and context section budgets",
  }),
  context_max_chars: Schema.optional(PositiveInt).annotate({
    description: "Maximum assembled system prompt characters",
  }),
  tool_output_multiplier: Schema.optional(Multiplier).annotate({
    description: "Scale generic tool output and read limits",
  }),
  compaction_reserve_tokens: Schema.optional(NonNegativeInt).annotate({
    description: "Tokens reserved before compaction overflow",
  }),
  preserve_recent_tokens: Schema.optional(NonNegativeInt).annotate({
    description: "Tokens kept verbatim after compaction",
  }),
}).annotate({ identifier: "ConfigBoost" })

export type Info = Schema.Schema.Type<typeof Info>
