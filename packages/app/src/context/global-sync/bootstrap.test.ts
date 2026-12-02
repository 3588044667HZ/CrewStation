import { describe, expect, test } from "bun:test"
import { createStore } from "solid-js/store"
import { QueryClient } from "@tanstack/solid-query"
import type { Config, OpencodeClient, Project } from "@opencode-ai/sdk/v2/client"
import type { NormalizedProviderListResponse } from "@crewstation/session-ui/context"
import {
  bootstrapDirectory,
  loadAgentsQuery,
  loadCommands,
  loadGlobalConfigQuery,
  loadPathQuery,
  loadProjectsQuery,
  loadProvidersQuery,
  loadReferencesQuery,
} from "./bootstrap"
import type { State, VcsCache } from "./types"
import { ServerScope } from "@/utils/server-scope"

const provider = { all: new Map(), connected: [], default: {} } satisfies NormalizedProviderListResponse

function directoryState() {
  return createStore<State>({
    status: "loading",
    agent: [],
    command: [],
    reference: [],
    project: "",
    projectMeta: undefined,
    icon: undefined,
    provider_ready: true,
    provider,
    config: {},
    path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
    session: [],
    sessionTotal: 0,
    session_status: {},
    session_working(id: string) {
      return this.session_status[id]?.type !== "idle"
    },
    session_diff: {},
    todo: {},
    permission: {},
    question: {},
    mcp_ready: true,
    mcp: {},
    mcp_resource: {},
    lsp_ready: true,
    lsp: [],
    vcs: undefined,
    limit: 5,
    message: {},
    session_message: {},
    part: {},
    part_text_accum_delta: {},
  })
}

describe("bootstrapDirectory", () => {
  test("uses legacy endpoints while refreshing a directory", async () => {
    const legacyConfigReads: string[] = []
    const mcpReads: string[] = []
    const [store, setStore] = directoryState()

    await bootstrapDirectory({
      directory: "/project",
      scope: ServerScope.local,
      mcp: true,
      global: {
        config: {} satisfies Config,
        path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
        project: [{ id: "project", worktree: "/project" } as Project],
        provider,
      },
      sdk: {
        app: { agents: async () => ({ data: [{ name: "build", mode: "primary" }] }) },
        config: {
          get: async () => {
            legacyConfigReads.push("directory")
            return { data: {} }
          },
        },
        session: { status: async () => ({ data: {} }) },
        vcs: { get: async () => ({ data: undefined }) },
        command: {
          list: async () => {
            mcpReads.push("command")
            return { data: [] }
          },
        },
        permission: { list: async () => ({ data: [] }) },
        question: { list: async () => ({ data: [] }) },
        mcp: {
          status: async () => {
            mcpReads.push("status")
            return { data: {} }
          },
        },
        experimental: {
          resource: {
            list: async () => {
              mcpReads.push("resource")
              return { data: {} }
            },
          },
        },
        provider: { list: async () => ({ data: { all: [], connected: [], default: {} } }) },
      } as unknown as OpencodeClient,
      reference: { list: async () => [] },
      store,
      setStore,
      vcsCache: { setStore() {} } as unknown as VcsCache,
      loadSessions() {},
      translate: (key) => key,
      queryClient: new QueryClient(),
    })

    expect(store.status).toBe("partial")

    await new Promise((resolve) => setTimeout(resolve, 80))

    expect(store.status).toBe("complete")
    expect(legacyConfigReads).toEqual(["directory"])
    expect(mcpReads.sort()).toEqual(["command", "resource", "status"])
  })
})

describe("config queries", () => {
  test("loads legacy global config", async () => {
    const calls: string[] = []
    const config = { shell: "zsh" } satisfies Config
    const sdk = {
      global: {
        config: {
          get: async () => {
            calls.push("global")
            return { data: config }
          },
        },
      },
    } as unknown as OpencodeClient

    const result = await new QueryClient().fetchQuery(loadGlobalConfigQuery(ServerScope.local, sdk))

    expect(result).toEqual(config)
    expect(calls).toEqual(["global"])
  })
})

describe("query keys", () => {
  test("partitions identical directories by server scope", () => {
    const client = {} as OpencodeClient
    const remote = "https://debian.example" as typeof ServerScope.local

    expect([...loadPathQuery(ServerScope.local, "/repo", client).queryKey]).toEqual(["local", "/repo", "path"])
    expect([...loadPathQuery(remote, "/repo", client).queryKey]).toEqual(["https://debian.example", "/repo", "path"])
    expect([...loadProvidersQuery(remote, null, client).queryKey]).toEqual([
      "https://debian.example",
      null,
      "providers",
    ])
  })

  test("loads the legacy provider catalog", async () => {
    const calls: unknown[] = []
    const sdk = {
      provider: {
        list: async (input: unknown) => {
          calls.push(input)
          return { data: { all: [{ id: "openai", models: {} }], connected: ["openai"], default: {} } }
        },
      },
    } as unknown as OpencodeClient

    const result = await new QueryClient().fetchQuery(loadProvidersQuery(ServerScope.local, "/repo", sdk))

    expect(calls).toEqual([undefined])
    expect(result.connected).toEqual(["openai"])
  })

  test("loads agents from the legacy endpoint", async () => {
    const sdk = {
      app: { agents: async () => ({ data: [{ name: "build", mode: "primary" }] }) },
    } as unknown as OpencodeClient

    const result = await new QueryClient().fetchQuery(loadAgentsQuery(ServerScope.local, "/repo", sdk))

    expect(result).toMatchObject([{ name: "build", mode: "primary" }])
  })

  test("loads commands from the legacy endpoint", async () => {
    const sdk = {
      command: {
        list: async () => ({
          data: [{ name: "review", template: "Review files" }],
        }),
      },
    } as unknown as OpencodeClient

    const result = await loadCommands("/repo", sdk)

    expect(result).toEqual([{ name: "review", template: "Review files" }])
  })

  test("loads projects from the legacy endpoint", async () => {
    const sdk = {
      project: {
        list: async () => ({
          data: [
            { id: "b", worktree: "/b", time: { created: 1, updated: 1 }, sandboxes: [] },
            { id: "a", worktree: "/a", time: { created: 1, updated: 1 }, sandboxes: [] },
          ],
        }),
      },
    } as unknown as OpencodeClient

    const result = await new QueryClient().fetchQuery(loadProjectsQuery(ServerScope.local, sdk))

    expect(result.map((project) => project.id)).toEqual(["a", "b"])
  })

  test("loads references through the V1 reference API for the requested directory", async () => {
    const calls: Array<string | undefined> = []
    const reference: Parameters<typeof loadReferencesQuery>[2] = {
      list: async (input) => {
        calls.push(input?.location?.directory)
        return [{ name: "AGENTS.md", path: "/repo/AGENTS.md", source: { type: "local", path: "/repo/AGENTS.md" } }]
      },
    }

    const result = await new QueryClient().fetchQuery(loadReferencesQuery(ServerScope.local, "/repo", reference))

    expect(result).toHaveLength(1)
    expect(calls).toEqual(["/repo"])
  })
})
