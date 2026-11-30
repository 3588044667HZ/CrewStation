import { describe, expect, test } from "bun:test"
import {
  activeStatusMap,
  basicAuthHeaders,
  currentAgentTeamsPath,
  fetchCurrentList,
  isBlackboardEntry,
  isPeerInboxMessage,
  parseDataList,
  teamChildrenFromSessions,
} from "./agent-teams"

describe("currentAgentTeamsPath", () => {
  test("builds encoded current API paths", () => {
    expect(currentAgentTeamsPath("ses_1", "blackboard")).toBe("/api/session/ses_1/blackboard")
    expect(currentAgentTeamsPath("ses 1/2", "inbox")).toBe("/api/session/ses%201%2F2/inbox")
  })
})

describe("basicAuthHeaders", () => {
  test("is omitted when no password is configured", () => {
    expect(basicAuthHeaders({})).toBeUndefined()
  })

  test("encodes the configured credentials", () => {
    expect(basicAuthHeaders({ username: "kit", password: "secret" })).toEqual({
      Authorization: `Basic ${btoa("kit:secret")}`,
    })
  })
})

const entry = { key: "plan", value: "ship it", version: 1 }

describe("parseDataList", () => {
  test("returns the data array", () => {
    expect(parseDataList({ data: [entry] }, "/api/blackboard", isBlackboardEntry)).toEqual([entry])
  })

  test("rejects malformed responses with the request path", () => {
    expect(() => parseDataList({ data: "nope" }, "/api/blackboard", isBlackboardEntry)).toThrow("/api/blackboard")
    expect(() => parseDataList(null, "/api/inbox", isPeerInboxMessage)).toThrow("/api/inbox")
    expect(() => parseDataList({ data: [{ key: "missing value" }] }, "/api/blackboard", isBlackboardEntry)).toThrow(
      "/api/blackboard",
    )
  })
})

describe("fetchCurrentList", () => {
  test("parses { data } and attaches Basic auth", async () => {
    const authorizations: Array<string | null> = []
    const data = await fetchCurrentList({
      url: "http://localhost:4096",
      path: "/api/session/ses_1/blackboard",
      server: { username: "opencode", password: "secret" },
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        authorizations.push(new Request(input, init).headers.get("Authorization"))
        return new Response(JSON.stringify({ data: [entry] }), {
          headers: { "content-type": "application/json" },
        })
      }) as unknown as typeof globalThis.fetch,
      isItem: isBlackboardEntry,
    })

    expect(data).toEqual([entry])
    expect(authorizations[0]).toBe("Basic b3BlbmNvZGU6c2VjcmV0")
  })

  test("throws a useful error on non-2xx responses", async () => {
    const request = fetchCurrentList({
      url: "http://localhost:4096",
      path: "/api/session/ses_1/inbox",
      server: {},
      fetch: (async () =>
        new Response("missing", { status: 404, statusText: "Not Found" })) as unknown as typeof globalThis.fetch,
      isItem: isPeerInboxMessage,
    })

    await expect(request).rejects.toThrow("404 Not Found")
    await expect(request).rejects.toThrow("/api/session/ses_1/inbox")
  })
})

describe("teamChildrenFromSessions", () => {
  test("keeps only fields the team rows use", () => {
    expect(
      teamChildrenFromSessions([
        { id: "ses_1", title: "first", agent: "build" },
        { id: "ses_2", title: "second" },
      ]),
    ).toEqual([
      { id: "ses_1", title: "first", agent: "build" },
      { id: "ses_2", title: "second" },
    ])
  })
})

describe("activeStatusMap", () => {
  test("maps running V2 sessions to the legacy busy shape", () => {
    expect(activeStatusMap({ ses_1: { type: "running" } })).toEqual({ ses_1: { type: "busy" } })
  })
})
