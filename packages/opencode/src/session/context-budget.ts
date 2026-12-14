import type { ConfigBoostV1 } from "@crewstation/core/v1/config/boost"

// 上下文 section 的字符预算：按来源独立截断，避免单个来源挤占整个 system prompt。
export const LIMITS = {
  base: 48 * 1024,
  user: 32 * 1024,
  environment: 16 * 1024,
  instructions: 32 * 1024,
  mcp: 32 * 1024,
  packs: 16 * 1024,
  team: 8 * 1024,
  skills: 40_000,
} as const

export type Stability = "static" | "session" | "turn"

export type PromptSection = {
  readonly id: string
  readonly content: string | undefined
  readonly stability: Stability
  readonly priority: number
  readonly maxChars: number
}

const CHARACTERS_PER_TOKEN = 4
const SYSTEM_CONTEXT_RATIO = 0.15
const MIN_SYSTEM_CONTEXT_CHARS = 12_000
const MAX_SYSTEM_CONTEXT_CHARS = 160_000

export function totalBudget(
  model: { readonly limit: { readonly context: number } },
  boost?: ConfigBoostV1.Info,
): number {
  const context = model.limit.context
  const max = boost?.enabled === true && boost.context_max_chars ? boost.context_max_chars : MAX_SYSTEM_CONTEXT_CHARS
  if (!Number.isFinite(context) || context <= 0) return max
  const multiplier = boost?.enabled === true ? (boost.context_multiplier ?? 1) : 1
  return Math.max(
    MIN_SYSTEM_CONTEXT_CHARS,
    Math.min(max, Math.floor(context * CHARACTERS_PER_TOKEN * SYSTEM_CONTEXT_RATIO * multiplier)),
  )
}

export type Section = {
  readonly id: string
  readonly content: string | undefined
  readonly maxChars: number
}

// skills catalog 使用窗口 2%、最多 10k tokens；按 4 字符/token 估算字符预算。
export function skillsBudget(model: { readonly limit: { readonly context: number } }): number {
  const context = model.limit.context
  if (!Number.isFinite(context) || context <= 0) return LIMITS.skills
  return Math.max(1, Math.min(10_000, Math.floor(context * 0.02))) * 4
}

export function truncateSection(content: string, maxChars: number, id: string): string {
  if (maxChars <= 0) return ""
  if (content.length <= maxChars) return content

  const omitted = content.length - maxChars
  const marker = `\n\n[... ${id} context truncated: ${omitted} chars omitted ...]\n\n`
  const room = maxChars - marker.length
  if (room <= 0) return content.slice(0, maxChars)

  const head = Math.ceil(room * 0.75)
  const tail = room - head
  return content.slice(0, head) + marker + (tail > 0 ? content.slice(content.length - tail) : "")
}

export function assemble(sections: readonly Section[]): string[] {
  return sections.flatMap((section) =>
    section.content ? [truncateSection(section.content, section.maxChars, section.id)] : [],
  )
}

const STABILITY_ORDER: Record<Stability, number> = {
  static: 0,
  session: 1,
  turn: 2,
}

export function assembleSections(
  sections: readonly PromptSection[],
  totalChars = Number.POSITIVE_INFINITY,
  multiplier = 1,
): string[] {
  const present = sections.filter((section): section is PromptSection & { content: string } => !!section.content)
  if (present.length === 0) return []

  const allocation = new Map<string, number>()
  let remaining = Math.max(0, totalChars)
  for (const section of present.toSorted((a, b) => b.priority - a.priority)) {
    const max = Math.min(Math.floor(section.maxChars * multiplier), remaining)
    allocation.set(section.id, Math.max(0, max))
    remaining = Math.max(0, remaining - Math.min(section.content.length, max))
  }

  return present
    .toSorted((a, b) => STABILITY_ORDER[a.stability] - STABILITY_ORDER[b.stability])
    .map((section) => truncateSection(section.content, allocation.get(section.id) ?? 0, section.id))
}

export * as ContextBudget from "./context-budget"
