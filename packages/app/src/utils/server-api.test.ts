import { describe, expect, test } from "bun:test"
import type {
  BackupRunResult,
  BackupSnapshotSummary,
  BackupStatus,
  ReferenceInfo,
} from "@opencode-ai/sdk/v2/client"
import { createSdkForServer, createServerRequest } from "./server"
import { createServerApi } from "./server-api"

function setup(responses?: {
  vcs?: { branch: string; default_branch: string }
  reference?: ReferenceInfo[]
  backupStatus?: BackupStatus
  backupRun?: BackupRunResult
  backupSnapshots?: BackupSnapshotSummary[]
}) {
  const requests: Request[] = []
  const fetcher = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init)
      requests.push(request)
      const path = new URL(request.url).pathname
      if (request.method === "PATCH") {
        return Response.json({
          id: "ses_1",
          slug: "ses_1",
          projectID: "project",
          directory: "/repo",
          title: "Session",
          version: "1",
          time: { created: 1, updated: 1 },
        })
      }
      if (request.method === "POST" && request.url.endsWith("/prompt_async"))
        return new Response(undefined, { status: 204 })
      if (request.method === "GET" && path === "/vcs") return Response.json(responses?.vcs ?? {})
      if (request.method === "GET" && path === "/reference") return Response.json(responses?.reference ?? [])
      if (request.method === "GET" && path === "/backup/status")
        return Response.json(responses?.backupStatus ?? {})
      if (request.method === "GET" && path === "/backup/snapshots")
        return Response.json(responses?.backupSnapshots ?? [])
      if (request.method === "POST" && path === "/backup/run") return Response.json(responses?.backupRun ?? {})
      if (request.method === "POST" && path === "/backup/configure")
        return Response.json(responses?.backupStatus ?? {})
      if (request.method === "GET") return Response.json([])
      return new Response(undefined, { status: 204 })
    },
    { preconnect: globalThis.fetch.preconnect },
  )
  const server = { url: "http://localhost:4096" }
  const api = createServerApi({
    legacy: (directory) => createSdkForServer({ server, fetch: fetcher, directory, throwOnError: true }),
    directory: "/repo",
    request: createServerRequest(server, fetcher),
  })
  return { api, requests }
}

describe("createServerApi", () => {
  test("reads project directories from the project directory endpoint", async () => {
    const { api, requests } = setup()

    expect(await api.project.directories({ projectID: "global" })).toEqual([])
    expect(requests[0]?.url).toContain("/project/global/directories")
  })

  test("converts current prompts to the legacy prompt contract", async () => {
    const { api, requests } = setup()
    await api.session.prompt({
      sessionID: "ses_1",
      id: "msg_1",
      text: "hello @src/index.ts",
      agent: "build",
      model: { providerID: "provider", modelID: "model" },
      files: [
        { uri: "file:///repo/src/index.ts", name: "index.ts", mention: { text: "@src/index.ts", start: 6, end: 19 } },
        { uri: "data:text/plain;base64,aGVsbG8=", name: "notes.txt" },
      ],
    })

    expect(new URL(requests[0]!.url).pathname).toBe("/session/ses_1/prompt_async")
    const body = await requests[0]!.json()
    expect(body).toMatchObject({
      messageID: "msg_1",
      agent: "build",
      model: { providerID: "provider", modelID: "model" },
      parts: [
        { type: "text", text: "hello @src/index.ts" },
        {
          type: "file",
          mime: "text/plain",
          url: "file:///repo/src/index.ts",
          filename: "index.ts",
          source: {
            type: "file",
            text: { value: "@src/index.ts", start: 6, end: 19 },
            path: "file:///repo/src/index.ts",
          },
        },
        {
          type: "file",
          mime: "text/plain",
          url: "data:text/plain;base64,aGVsbG8=",
          filename: "notes.txt",
        },
      ],
    })
    expect(body.parts[2]).not.toHaveProperty("source")
  })

  test("preserves original parts for optimistic reconciliation", async () => {
    const { api, requests } = setup()
    await api.session.prompt({
      sessionID: "ses_1",
      id: "msg_1",
      text: "look",
      files: [{ uri: "data:image/png;base64,AAAA", name: "image.png" }],
      legacyParts: [
        { id: "prt_text", type: "text", text: "look" },
        { id: "prt_image", type: "file", mime: "image/png", url: "data:image/png;base64,AAAA", filename: "image.png" },
      ],
    })

    expect((await requests[0]!.json()).parts).toEqual([
      { id: "prt_text", type: "text", text: "look" },
      { id: "prt_image", type: "file", mime: "image/png", url: "data:image/png;base64,AAAA", filename: "image.png" },
    ])
  })

  test("uses the global legacy session search endpoint", async () => {
    const { api, requests } = setup()
    await api.session.list({ parentID: null, search: "session", limit: 50 })

    expect(new URL(requests[0]!.url).pathname).toBe("/experimental/session")
  })

  test("translates current file searches to the legacy dirs parameter", async () => {
    const { api, requests } = setup()
    await api.file.find({ location: { directory: "/repo" }, query: "src", type: "file", limit: 20 })

    const url = new URL(requests[0]!.url)
    expect(url.pathname).toBe("/find/file")
    expect(url.searchParams.get("dirs")).toBe("false")
    expect(url.searchParams.get("limit")).toBe("20")
  })

  test("routes permission replies through the requested directory", async () => {
    const { api, requests } = setup()
    await api.permission.reply({
      sessionID: "ses_1",
      requestID: "permission_1",
      reply: "once",
      location: { directory: "/other" },
    })

    expect(new URL(requests[0]!.url).pathname).toBe("/session/ses_1/permissions/permission_1")
    expect(new URL(requests[0]!.url).searchParams.get("directory")).toBe("/other")
  })

  test("disposes the legacy instance after connecting a provider", async () => {
    const { api, requests } = setup()

    await api.integration.connect.key({
      integrationID: "openrouter",
      key: "secret",
      location: { directory: "/repo" },
    })

    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/auth/openrouter",
      "/instance/dispose",
      "/instance/dispose",
    ])
    expect(requests[1]!.headers.get("x-opencode-directory")).toBe("%2Frepo")
    expect(requests[2]!.headers.get("x-opencode-directory")).toBeNull()
  })

  test("lists references from the V1 reference endpoint for the requested directory", async () => {
    const reference = [{ name: "docs", path: "/repo/docs", source: { type: "local" as const, path: "/repo/docs" } }]
    const { api, requests } = setup({ reference })

    expect(await api.reference.list({ location: { directory: "/repo" } })).toEqual(reference)

    expect(new URL(requests[0]!.url).pathname).toBe("/reference")
    expect(requests[0]!.headers.get("x-opencode-directory")).toBe("%2Frepo")
  })

  test("drives backup status, run, snapshots, and configure through V1 endpoints", async () => {
    const backupStatus: BackupStatus = {
      running: false,
      configured: true,
      enabled: true,
      schedule: "30 3 * * *",
      retention: 7,
      tokenConfigured: true,
      server: "https://backup.example.com",
      username: "alice",
    }
    const backupRun: BackupRunResult = { running: true, skipped: false, durationMs: 0 }
    const backupSnapshots: BackupSnapshotSummary[] = [
      { id: "snapshot-1", createdAt: "2026-11-14T03:30:00.000Z", totalBytes: 2048, fileCount: 4 },
    ]
    const { api, requests } = setup({ backupStatus, backupRun, backupSnapshots })

    expect(await api.backup.status()).toEqual(backupStatus)
    expect(await api.backup.run()).toEqual(backupRun)
    expect(await api.backup.snapshots({ limit: 5 })).toEqual(backupSnapshots)
    expect(
      await api.backup.configure({
        enabled: true,
        server: "https://backup.example.com",
        username: "alice",
        token: "secret",
        schedule: "30 3 * * *",
      }),
    ).toEqual(backupStatus)

    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/backup/status",
      "/backup/run",
      "/backup/snapshots",
      "/backup/configure",
    ])
    expect(new URL(requests[2]!.url).searchParams.get("limit")).toBe("5")
    expect(requests[3]!.headers.get("Content-Type")).toBe("application/json")
    expect(await requests[3]!.json()).toMatchObject({ server: "https://backup.example.com", token: "secret" })
  })
})
