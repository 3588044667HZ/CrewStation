import { describe, expect, test } from "bun:test"
import type { OpencodeClient } from "@opencode-ai/sdk/v2/client"
import { QueryClient } from "@tanstack/solid-query"
import { canDisposeDirectory, pickDirectoriesToEvict } from "./global-sync/eviction"
import { estimateRootSessionTotal } from "./global-sync/session-load"
import {
  loadActiveSessionsQuery,
  loadLspQuery,
  loadMcpQuery,
  loadMcpResourcesQuery,
  seedActiveSessionStatuses,
} from "./server-sync"
import { ServerScope } from "@/utils/server-scope"
import { createServerSession } from "./server-session"

describe("MCP queries", () => {
  test("loads legacy servers for the requested directory", async () => {
    const queryClient = new QueryClient()
    const sdk = {
      mcp: {
        status: async () => ({
          data: {
            docs: { status: "connected" },
            search: { status: "failed", error: "unavailable" },
          },
        }),
      },
    } as unknown as OpencodeClient
    const result = await queryClient.fetchQuery(loadMcpQuery(ServerScope.local, "/project", sdk))

    expect(result).toEqual({
      docs: { status: "connected" },
      search: { status: "failed", error: "unavailable" },
    })
  })

  test("loads and keys the legacy resource catalog", async () => {
    const queryClient = new QueryClient()
    const sdk = {
      experimental: {
        resource: {
          list: async () => ({
            data: {
              "docs:docs://guide": { client: "docs", name: "Guide", uri: "docs://guide" },
            },
          }),
        },
      },
    } as unknown as OpencodeClient
    const result = await queryClient.fetchQuery(loadMcpResourcesQuery(ServerScope.local, "/project", sdk))

    expect(result).toMatchObject({
      "docs:docs://guide": { name: "Guide", uri: "docs://guide", server: "docs" },
    })
  })
})

describe("LSP query", () => {
  test("loads the legacy LSP endpoint", async () => {
    const sdk = {
      lsp: {
        status: async () => ({ data: [] }),
      },
    } as unknown as OpencodeClient
    const result = await new QueryClient().fetchQuery(loadLspQuery(ServerScope.local, "/project", sdk))

    expect(result).toEqual([])
  })
})

describe("active session query", () => {
  test("loads active sessions immediately and once per server cache", async () => {
    let calls = 0
    const queryClient = new QueryClient()
    const options = loadActiveSessionsQuery(ServerScope.local, async () => {
      calls++
      return { ses_running: { type: "running" } }
    })

    expect(await queryClient.fetchQuery(options)).toEqual({ ses_running: { type: "running" } })
    expect(await queryClient.fetchQuery(options)).toEqual({ ses_running: { type: "running" } })
    expect(calls).toBe(1)
    expect(options.enabled).toBe(true)
    expect(options.refetchInterval).toBe(10_000)
    expect([...options.queryKey]).toEqual([ServerScope.local, "activeSessions"])
  })

  test("clears statuses that disappeared from the active session list", () => {
    const session = createServerSession({} as OpencodeClient)
    session.set("session_status", "ses_stale", { type: "busy" })

    seedActiveSessionStatuses(session, {}, true)

    expect(session.data.session_status.ses_stale).toEqual({ type: "idle" })
    expect(session.data.session_working("ses_stale")).toBe(false)
  })

  test("promotes an idle status back to busy when the server reports a running session", () => {
    const session = createServerSession({} as OpencodeClient)
    session.set("session_status", "ses_resumed", { type: "idle" })

    seedActiveSessionStatuses(session, { ses_resumed: { type: "running" } })

    expect(session.data.session_status.ses_resumed).toEqual({ type: "busy" })
    expect(session.data.session_working("ses_resumed")).toBe(true)
  })

  test("keeps statuses that were written after the poll started", () => {
    const session = createServerSession({} as OpencodeClient)
    const startedAt = Date.now()
    session.set("session_status", "ses_live", { type: "busy" })

    seedActiveSessionStatuses(session, {}, true, { startedAt })

    expect(session.data.session_status.ses_live).toEqual({ type: "busy" })
  })

  test("only clears statuses from directories covered by the poll", () => {
    const session = createServerSession({} as OpencodeClient)
    session.set("session_status", "ses_a", { type: "busy" })
    session.set("session_status", "ses_b", { type: "busy" })

    seedActiveSessionStatuses(session, {}, true, { clearable: (sessionID) => sessionID === "ses_a" })

    expect(session.data.session_status.ses_a).toEqual({ type: "idle" })
    expect(session.data.session_status.ses_b).toEqual({ type: "busy" })
  })

  test("does not overwrite statuses already written by events", () => {
    const session = createServerSession({} as OpencodeClient)
    session.set("session_status", "ses_retry", { type: "retry", attempt: 2, message: "retrying", next: 10 })

    seedActiveSessionStatuses(session, {
      ses_running: { type: "running" },
      ses_retry: { type: "running" },
    })

    expect(session.data.session_status.ses_running).toEqual({ type: "busy" })
    expect(session.data.session_status.ses_retry).toEqual({
      type: "retry",
      attempt: 2,
      message: "retrying",
      next: 10,
    })
  })
})

describe("pickDirectoriesToEvict", () => {
  test("keeps pinned stores and evicts idle stores", () => {
    const now = 5_000
    const picks = pickDirectoriesToEvict({
      stores: ["a", "b", "c", "d"],
      state: new Map([
        ["a", { lastAccessAt: 1_000 }],
        ["b", { lastAccessAt: 4_900 }],
        ["c", { lastAccessAt: 4_800 }],
        ["d", { lastAccessAt: 3_000 }],
      ]),
      pins: new Set(["a"]),
      max: 2,
      ttl: 1_500,
      now,
    })

    expect(picks).toEqual(["d", "c"])
  })
})

describe("estimateRootSessionTotal", () => {
  test("keeps exact total for full fetches", () => {
    expect(estimateRootSessionTotal({ count: 42, limit: 10, limited: false })).toBe(42)
  })

  test("marks has-more for full-limit limited fetches", () => {
    expect(estimateRootSessionTotal({ count: 10, limit: 10, limited: true })).toBe(11)
  })

  test("keeps exact total when limited fetch is under limit", () => {
    expect(estimateRootSessionTotal({ count: 9, limit: 10, limited: true })).toBe(9)
  })
})

describe("canDisposeDirectory", () => {
  test("rejects pinned or inflight directories", () => {
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: true,
        booting: false,
        loadingSessions: false,
      }),
    ).toBe(false)
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: true,
        loadingSessions: false,
      }),
    ).toBe(false)
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: false,
        loadingSessions: true,
      }),
    ).toBe(false)
  })

  test("allows idle directories with stores", () => {
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: false,
        loadingSessions: false,
      }),
    ).toBe(true)
  })
})
