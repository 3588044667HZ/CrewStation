import type { Config } from "@/config/config"
import { ConfigV1 } from "@crewstation/core/v1/config/config"
import { SessionV1 } from "@crewstation/core/v1/session"
import type { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import type { MessageV2 } from "./message-v2"

const COMPACTION_BUFFER = 20_000

export function usable(input: { cfg: ConfigV1.Info; model: Provider.Model; outputTokenMax?: number }) {
  const context = input.model.limit.context
  if (context === 0) return 0

  const output = ProviderTransform.maxOutputTokens(input.model, input.outputTokenMax, input.cfg.experimental?.boost)
  const boostReserved =
    input.cfg.experimental?.boost?.enabled === true
      ? input.cfg.experimental.boost.compaction_reserve_tokens
      : undefined
  const reserved =
    input.cfg.compaction?.reserved ??
    boostReserved ??
    Math.min(COMPACTION_BUFFER, output)
  return input.model.limit.input
    ? Math.max(0, input.model.limit.input - reserved)
    : Math.max(0, context - output)
}

export function isOverflow(input: {
  cfg: ConfigV1.Info
  tokens: SessionV1.Assistant["tokens"]
  model: Provider.Model
  outputTokenMax?: number
}) {
  if (input.cfg.compaction?.auto === false) return false
  if (input.model.limit.context === 0) return false

  const count =
    input.tokens.total || input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write
  return count >= usable(input)
}
