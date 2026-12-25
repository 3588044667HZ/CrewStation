import { describe, expect, test } from "bun:test"
import type { SessionV1 } from "@crewstation/core/v1/session"
import { MemoryView } from "../../src/session/memory-view"

const base = {
  sessionID: "ses_parent",
  messageID: "msg_1",
  time: { created: 1 },
}

function msg(id: string, role: "user" | "assistant", parts: SessionV1.Part[]): SessionV1.WithParts {
  const info =
    role === "user"
      ? {
          id,
          role,
          sessionID: "ses_parent",
          agent: "build",
          model: { providerID: "test", modelID: "test-model" },
          time: { created: 1 },
        }
      : {
          id,
          role,
          sessionID: "ses_parent",
          mode: "build",
          agent: "build",
          cost: 0,
          path: { cwd: "/tmp", root: "/tmp" },
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: "test-model",
          providerID: "test",
          time: { created: 1 },
        }
  return { info, parts } as unknown as SessionV1.WithParts
}

function textPart(id: string, text: string, extra?: { synthetic?: boolean; ignored?: boolean }): SessionV1.TextPart {
  return { ...base, id, type: "text", text, ...extra } as unknown as SessionV1.TextPart
}

function reasoningPart(id: string, text: string): SessionV1.ReasoningPart {
  return { ...base, id, type: "reasoning", text, time: { start: 1, end: 2 } } as unknown as SessionV1.ReasoningPart
}

function toolPart(id: string, output: string): SessionV1.ToolPart {
  return {
    ...base,
    id,
    type: "tool",
    callID: `call-${id}`,
    tool: "read",
    state: {
      status: "completed",
      input: { filePath: "/tmp/file.txt" },
      output,
      title: "read",
      metadata: {},
      time: { start: 1, end: 2 },
    },
  } as unknown as SessionV1.ToolPart
}

const messages = [
  msg("msg_1", "user", [textPart("prt_1", "Build the memory experiment. Do not restart the server.")]),
  msg("msg_2", "assistant", [
    reasoningPart("prt_2", "private reasoning about the server"),
    textPart("prt_3", "I will inspect the parser first."),
    toolPart("prt_4", "parser output: unique-tool-output"),
  ]),
  msg("msg_3", "assistant", [
    textPart("prt_5", "The parser accepts exact quotes."),
    textPart("prt_6", "synthetic reminder", { synthetic: true }),
  ]),
]

describe("session.memory-view", () => {
  test("resolves a unique quote range across user and assistant text", () => {
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "Build the memory experiment", toText: "accepts exact quotes", label: "spec" }],
    })
    expect(result).toEqual({
      ok: true,
      views: [
        {
          label: "spec",
          parentSessionID: "ses_parent",
          selectors: { fromText: "Build the memory experiment", toText: "accepts exact quotes", label: "spec" },
          content:
            "Build the memory experiment. Do not restart the server.\n\nI will inspect the parser first.\n\nThe parser accepts exact quotes",
          chars: 122,
          bytes: 122,
          sources: [
            { messageID: "msg_1", partID: "prt_1", role: "user", kind: "user" },
            { messageID: "msg_2", partID: "prt_3", role: "assistant", kind: "assistant" },
            { messageID: "msg_3", partID: "prt_5", role: "assistant", kind: "assistant" },
          ],
        },
      ],
    })
  })

  test("omitting toText selects the whole part containing fromText", () => {
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "parser accepts", label: "whole" }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.views[0]?.content).toBe("The parser accepts exact quotes.")
    expect(result.views[0]?.sources).toEqual([
      { messageID: "msg_3", partID: "prt_5", role: "assistant", kind: "assistant" },
    ])
  })

  test("normalizes whitespace for matching while preserving original content", () => {
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "Build   the memory\nexperiment" }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.views[0]?.content).toBe("Build the memory experiment. Do not restart the server.")
  })

  test("rejects ambiguous, missing, empty, and reversed quotes", () => {
    const duplicate = [
      msg("msg_1", "user", [textPart("prt_1", "repeat me once")]),
      msg("msg_2", "assistant", [textPart("prt_2", "repeat me twice")]),
    ]
    const ambiguous = MemoryView.resolve({
      sessionID: "ses_parent",
      messages: duplicate,
      selectors: [{ fromText: "repeat me" }],
    })
    expect(ambiguous.ok).toBe(false)
    if (ambiguous.ok) return
    expect(ambiguous.error).toContain("ambiguous")
    expect(ambiguous.error).toContain("message=msg_1")
    expect(ambiguous.error).toContain("message=msg_2")

    const missing = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "not in the transcript" }],
    })
    expect(missing.ok).toBe(false)
    if (missing.ok) return
    expect(missing.error).toContain("not found")

    const empty = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "   " }],
    })
    expect(empty.ok).toBe(false)
    if (empty.ok) return
    expect(empty.error).toContain("must not be empty")

    const reversed = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "accepts exact quotes", toText: "Build the memory experiment" }],
    })
    expect(reversed.ok).toBe(false)
    if (reversed.ok) return
    expect(reversed.error).toContain("toText must appear after fromText")
  })

  test("default excludes reasoning, tool calls, synthetic text, and the excluded message", () => {
    const reasoning = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "private reasoning" }],
    })
    expect(reasoning.ok).toBe(false)

    const tool = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "unique-tool-output" }],
    })
    expect(tool.ok).toBe(false)

    const synthetic = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "synthetic reminder" }],
    })
    expect(synthetic.ok).toBe(false)

    const excluded = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "Build the memory experiment" }],
      excludeMessageID: "msg_1",
    })
    expect(excluded.ok).toBe(false)
    if (excluded.ok) return
    expect(excluded.error).toContain("current assistant message is excluded")
  })

  test("ambiguous tool matches report the tool and message locations", () => {
    const duplicate = [
      msg("msg_1", "assistant", [toolPart("prt_1", "same tool output")]),
      msg("msg_2", "assistant", [toolPart("prt_2", "same tool output")]),
    ]
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages: duplicate,
      selectors: [{ fromText: "same tool output", include: ["tool"] }],
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toContain("tool:read message=msg_1")
    expect(result.error).toContain("tool:read message=msg_2")
  })

  test("explicit include selects reasoning and tool parts", () => {
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [
        { fromText: "private reasoning", include: ["reasoning"], label: "thought" },
        { fromText: "unique-tool-output", include: ["tool"], label: "tool" },
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.views[0]?.sources[0]).toEqual({
      messageID: "msg_2",
      partID: "prt_2",
      role: "assistant",
      kind: "reasoning",
    })
    expect(result.views[1]?.sources[0]).toEqual({
      messageID: "msg_2",
      partID: "prt_4",
      role: "assistant",
      kind: "tool",
      tool: "read",
      callID: "call-prt_4",
    })
  })

  test("renders source-tagged external context and strips content from manifests", () => {
    const result = MemoryView.resolve({
      sessionID: "ses_parent",
      messages,
      selectors: [{ fromText: "Build the memory experiment", label: "spec" }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const rendered = MemoryView.render({ sessionID: "ses_parent", views: result.views })
    expect(rendered).toContain('<curated_memory source="parent_agent" snapshot="true">')
    expect(rendered).toContain("not your own experience or actions")
    expect(rendered).toContain('<memory_view index="1" label="spec" parent_session="ses_parent"')
    expect(rendered).toContain("Build the memory experiment")
    const manifest = MemoryView.manifest(result.views)
    expect(manifest[0]).not.toHaveProperty("content")
    expect(manifest[0]).toMatchObject({ label: "spec", chars: 55, sources: [{ messageID: "msg_1", partID: "prt_1" }] })
  })
})
