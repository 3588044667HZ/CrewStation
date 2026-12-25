import { Schema } from "effect"
import { SessionV1 } from "@crewstation/core/v1/session"

export const Include = Schema.Literals(["user", "assistant", "tool", "reasoning"])
export type Include = Schema.Schema.Type<typeof Include>

export const Selector = Schema.Struct({
  fromText: Schema.String.annotate({
    description:
      'Exact unique text already visible in an earlier parent transcript message (the current assistant message is excluded; use include: ["tool"] for tool output). Whitespace runs are normalized; ambiguity fails.',
  }),
  toText: Schema.optional(Schema.String).annotate({
    description:
      "Optional exact unique end text appearing after fromText. Omit to select the whole message part containing fromText.",
  }),
  include: Schema.optional(Schema.Array(Include)).annotate({
    description:
      'Part kinds to search and include. Default ["user","assistant"]. "tool" and "reasoning" are selectable but usually noisy; use sparingly.',
  }),
  label: Schema.optional(Schema.String).annotate({ description: "Human-readable label for this memory view." }),
})
export type Selector = Schema.Schema.Type<typeof Selector>

export const Selectors = Schema.Array(Selector)
export type Selectors = Schema.Schema.Type<typeof Selectors>

export type SourceRef = {
  messageID: string
  partID: string
  role: "user" | "assistant"
  kind: Include
  tool?: string
  callID?: string
}

export type View = {
  label: string
  parentSessionID: string
  selectors: Selector
  content: string
  chars: number
  bytes: number
  sources: SourceRef[]
}

export type Manifest = {
  label: string
  selectors: Selector
  chars: number
  bytes: number
  sources: SourceRef[]
}

type Segment = SourceRef & {
  text: string
  start: number
  end: number
}

type Projection = {
  text: string
  segments: Segment[]
}

const DEFAULT_INCLUDE: readonly Include[] = ["user", "assistant"]

export function resolve(input: {
  sessionID: string
  messages: readonly SessionV1.WithParts[]
  selectors: readonly Selector[]
  excludeMessageID?: string
}): { ok: true; views: View[] } | { ok: false; error: string } {
  const views: View[] = []
  for (const [index, selector] of input.selectors.entries()) {
    const include = selector.include ?? DEFAULT_INCLUDE
    if (include.length === 0) {
      return { ok: false, error: `Memory selector ${index + 1}: include must not be empty` }
    }
    const includeSet = new Set(include)
    const projection = project(input.messages, includeSet, input.excludeMessageID)
    const from = findUnique(projection, selector.fromText, "fromText", index + 1, {
      include: includeSet,
      excludeMessageID: input.excludeMessageID,
    })
    if (!from.ok) return from
    let start = from.match.start
    let end = from.match.end
    if (selector.toText === undefined) {
      const segment = projection.segments.find((item) => from.match.start >= item.start && from.match.start < item.end)
      if (!segment) {
        return { ok: false, error: `Memory selector ${index + 1}: fromText matched no included transcript part` }
      }
      start = segment.start
      end = segment.end
    } else {
      const to = findUnique(projection, selector.toText, "toText", index + 1, {
        include: includeSet,
        excludeMessageID: input.excludeMessageID,
      })
      if (!to.ok) return to
      if (to.match.start < from.match.end) {
        return {
          ok: false,
          error: `Memory selector ${index + 1}: toText must appear after fromText`,
        }
      }
      end = to.match.end
    }
    const content = projection.text.slice(start, end)
    const sources = projection.segments
      .filter((segment) => segment.start < end && segment.end > start)
      .map(({ text: _text, start: _start, end: _end, ...source }) => source)
    const uniqueSources = sources.filter(
      (source, sourceIndex) =>
        sources.findIndex(
          (item) => item.messageID === source.messageID && item.partID === source.partID && item.kind === source.kind,
        ) === sourceIndex,
    )
    const label = selector.label?.trim() || `memory ${index + 1}`
    views.push({
      label,
      parentSessionID: input.sessionID,
      selectors: selector,
      content,
      chars: content.length,
      bytes: Buffer.byteLength(content, "utf8"),
      sources: uniqueSources,
    })
  }
  return { ok: true, views }
}

export function manifest(views: readonly View[]): Manifest[] {
  return views.map(({ content: _content, parentSessionID: _parentSessionID, ...item }) => item)
}

export function render(input: { sessionID: string; views: readonly View[] }): string {
  if (input.views.length === 0) return ""
  const lines = [
    `<curated_memory source="parent_agent" snapshot="true">`,
    "This block is external task context selected by your parent agent from its own session. It is not your own experience or actions. Do not continue it as your own history.",
  ]
  for (const [index, view] of input.views.entries()) {
    lines.push(
      `<memory_view index="${index + 1}" label="${escapeAttribute(view.label)}" parent_session="${escapeAttribute(input.sessionID)}" sources="${view.sources.length}" chars="${view.chars}">`,
    )
    lines.push(view.content)
    lines.push("</memory_view>")
  }
  lines.push("</curated_memory>")
  return lines.join("\n")
}

function project(messages: readonly SessionV1.WithParts[], include: Set<Include>, excludeMessageID?: string) {
  const segments: Segment[] = []
  const parts: string[] = []
  let offset = 0
  for (const message of messages) {
    if (excludeMessageID && message.info.id === excludeMessageID) continue
    const role = message.info.role
    if (role !== "user" && role !== "assistant") continue
    for (const part of message.parts) {
      if (part.type !== "text" && part.type !== "reasoning" && part.type !== "tool") continue
      if (part.type === "text" && (part.ignored || part.synthetic)) continue
      const kind: Include = part.type === "text" ? role : part.type === "reasoning" ? "reasoning" : "tool"
      if (!include.has(kind)) continue
      const text =
        part.type === "text" || part.type === "reasoning"
          ? part.text
          : renderToolPart(part)
      if (text.trim().length === 0) continue
      if (parts.length > 0) offset += 2
      const start = offset
      const end = start + text.length
      parts.push(text)
      segments.push({
        messageID: message.info.id,
        partID: part.id,
        role,
        kind,
        ...(part.type === "tool" ? { tool: part.tool, callID: part.callID } : {}),
        text,
        start,
        end,
      })
      offset = end
    }
  }
  return { text: parts.join("\n\n"), segments } satisfies Projection
}

function renderToolPart(part: SessionV1.ToolPart) {
  const lines = [`[tool ${part.tool} call=${part.callID} status=${part.state.status}]`]
  if (part.state.status === "pending") {
    lines.push(part.state.raw)
    return lines.join("\n")
  }
  lines.push(`input: ${JSON.stringify(part.state.input)}`)
  if (part.state.status === "completed") {
    lines.push("output:")
    lines.push(part.state.output)
  } else if (part.state.status === "error") {
    lines.push(`error: ${part.state.error}`)
  }
  return lines.join("\n")
}

function findUnique(
  projection: Projection,
  quote: string,
  field: "fromText" | "toText",
  index: number,
  options: { include: ReadonlySet<Include>; excludeMessageID?: string },
): { ok: true; match: { start: number; end: number } } | { ok: false; error: string } {
  const text = projection.text
  const trimmed = quote.trim()
  if (!trimmed) return { ok: false, error: `Memory selector ${index}: ${field} must not be empty` }
  const pattern = new RegExp(
    trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
    "g",
  )
  const matches: { start: number; end: number }[] = []
  while (true) {
    const match = pattern.exec(text)
    if (!match) break
    matches.push({ start: match.index, end: match.index + match[0].length })
    if (match[0].length === 0) pattern.lastIndex += 1
  }
  const preview = trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed
  if (matches.length === 0) {
    const hint = options.excludeMessageID
      ? ' (the current assistant message is excluded; quote an earlier message or use include: ["tool"] for tool output)'
      : ' (searched kinds: ' +
        [...options.include].join(", ") +
        '; tool/reasoning parts require include: ["tool"] or ["reasoning"])'
    return {
      ok: false,
      error: `Memory selector ${index}: ${field} quote not found in the included parent transcript${hint}: ${JSON.stringify(preview)}`,
    }
  }
  if (matches.length > 1) {
    const hits = matches.map((match) => {
      const segment = projection.segments.find((item) => match.start >= item.start && match.start < item.end)
      if (!segment) return `offset=${match.start}`
      return `${segment.kind}${segment.tool ? `:${segment.tool}` : ""} message=${segment.messageID} part=${segment.partID}`
    })
    return {
      ok: false,
      error: `Memory selector ${index}: ${field} quote is ambiguous (${matches.length} matches: ${hits.join("; ")}); use a longer, more specific quote or narrow include: ${JSON.stringify(preview)}`,
    }
  }
  return { ok: true, match: matches[0] }
}

function escapeAttribute(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

export * as MemoryView from "./memory-view"
