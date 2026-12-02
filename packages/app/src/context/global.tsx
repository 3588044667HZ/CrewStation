import { createSimpleContext } from "@crewstation/ui/context"
import { batch, createEffect, createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createServerProjects, RECENTLY_CLOSED_DISPLAY_LIMIT, ServerConnection, useServer } from "./server"
import { pathKey } from "@/utils/path-key"
import { useServerHealth } from "@/utils/server-health"
import { createServerSdkContext } from "./server-sdk"
import { createServerSyncContext } from "./server-sync"
import { getOwner } from "solid-js/web"
import { QueryClient } from "@tanstack/solid-query"
import type { ServerScope } from "@/utils/server-scope"
import { recentSessionDirectories } from "./global-sync/session-projects"

export const { use: useGlobal, provider: GlobalProvider } = createSimpleContext({
  name: "Global",
  init: () => {
    const server = useServer()
    const serverHealth = useServerHealth(
      () => server.list,
      () => true,
    )
    const [store, setStore] = createStore({
      settings: {
        serverKey: undefined as ServerConnection.Key | undefined,
      },
    })

    const settingsServer = createMemo(() => {
      const list = server.list
      return list.find((conn) => ServerConnection.key(conn) === store.settings.serverKey) ?? list[0]
    })

    createEffect(() => {
      const conn = settingsServer()
      const key = conn ? ServerConnection.key(conn) : undefined
      if (store.settings.serverKey !== key) setStore("settings", "serverKey", key)
    })

    const serverCtxs = new Map<
      ServerConnection.Key,
      { dispose: () => void; serverCtx: ReturnType<typeof createServerCtx> }
    >()

    const owner = getOwner()

    const ensureServerCtx = (conn: ServerConnection.Any) => {
      const key = ServerConnection.key(conn)
      const existing = serverCtxs.get(key)
      if (existing) return existing.serverCtx
      const root = createRoot((dispose) => {
        const serverCtx = createServerCtx(conn, server.scope(key), server.projects.forServer(key))
        return { dispose, serverCtx }
      }, owner as any)
      serverCtxs.set(key, root)
      return root.serverCtx
    }

    createMemo(() => {
      for (const conn of server.list) {
        ensureServerCtx(conn)
      }
    })

    createEffect(() => {
      for (const [key] of serverCtxs) {
        if (!server.list.find((conn) => ServerConnection.key(conn) === key)) {
          const { dispose } = serverCtxs.get(key)!
          dispose()
          serverCtxs.delete(key)
        }
      }
    })

    return {
      servers: {
        list: () => server.list,
        health: serverHealth,
      },
      settings: {
        server: {
          get key() {
            return store.settings.serverKey
          },
          selected: settingsServer,
          set(key: ServerConnection.Key) {
            if (store.settings.serverKey !== key) setStore("settings", "serverKey", key)
          },
        },
      },
      ensureServerCtx(conn: ServerConnection.Any) {
        return ensureServerCtx(conn)
      },
    }
  },
})

function createServerCtx(
  conn: ServerConnection.Any,
  scope: ServerScope,
  projects: ReturnType<typeof createServerProjects>,
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnReconnect: false,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
      },
    },
  })
  const sdk = createServerSdkContext(conn, scope)
  const sync = createServerSyncContext(sdk)

  function enrich(project: { worktree: string; expanded: boolean }) {
    // Do not create a child store just to render the project list. A phone with
    // dozens of projects would otherwise hydrate dozens of stores on first paint.
    const childStore = sync.hasChild(project.worktree)
      ? sync.child(project.worktree, { bootstrap: false })[0]
      : undefined
    const projectID = childStore?.project
    const metadata = projectID
      ? sync.data.project.find((x) => x.id === projectID)
      : sync.data.project.find((x) => x.worktree === project.worktree || x.sandboxes?.includes(project.worktree))

    // Preserve local icon override from per-workspace localStorage cache (childStore.icon).
    // Without this, different subdirectories of the same git repo would share the same
    // icon from the database instead of using their individual overrides.
    const base = { ...metadata, ...project }
    if (childStore?.icon) {
      return { ...base, icon: { ...base.icon, override: childStore.icon } }
    }
    return base
  }

  const isLocal =
    (conn?.type === "sidecar" && conn.variant === "base") || (conn?.type === "http" && isLocalHost(conn.http.url))
  // Merge the server project list into the local list. A fresh browser (e.g. a
  // phone opening the LAN URL) starts empty, while a desktop may have a stale
  // or partial persisted list. Respect recently-closed entries so closing a
  // project does not immediately re-add it.
  createEffect(() => {
    if (!sync.data.ready) return
    const closed = new Set(projects.recentlyClosed().map((worktree) => pathKey(worktree)))
    const existing = new Set(projects.list().map((project) => pathKey(project.worktree)))
    const candidates = sync.data.project
      .filter(
        (project) =>
          project.id !== "global" &&
          !!project.worktree &&
          !closed.has(pathKey(project.worktree)) &&
          !existing.has(pathKey(project.worktree)),
      )
      .sort((left, right) => left.time.updated - right.time.updated)
    if (candidates.length === 0) return
    batch(() => {
      for (const project of candidates) projects.open(project.worktree)
      projects.touch(candidates[candidates.length - 1]!.worktree)
    })
  })

  // Headless servers group sessions from non-git directories under the single
  // `global` project, so /project cannot enumerate them. Ask the server for the
  // authoritative global directory list and retain the bounded session-derived
  // fallback for servers that predate that endpoint.
  let directoryProjectsRequested = false
  createEffect(() => {
    if (!sync.data.ready || directoryProjectsRequested) return
    directoryProjectsRequested = true
    void Promise.all([
      sdk.api.project
        .directories({
          projectID: "global",
          ...(sync.data.path.directory ? { location: { directory: sync.data.path.directory } } : {}),
        })
        .then((directories) => directories.map((item) => item.directory))
        .catch(() => [] as string[]),
      sdk.client.experimental.session
        .list({ limit: 200, roots: true })
        .then((result) =>
          recentSessionDirectories({
            sessions: (result.data ?? []).map((session) => ({
              parentID: session.parentID,
              projectID: session.projectID,
              location: { directory: session.directory },
              time: session.time,
            })),
            projects: sync.data.project,
            recentlyClosed: projects.recentlyClosed(),
          }),
        )
        .catch(() => [] as string[]),
    ]).then(([serverDirectories, sessionDirectories]) => {
      const closed = new Set(projects.recentlyClosed().map((worktree) => pathKey(worktree)))
      const existing = new Set([
        ...projects.list().map((project) => pathKey(project.worktree)),
        ...sync.data.project.flatMap((project) =>
          [project.worktree, ...(project.sandboxes ?? [])].map((directory) => pathKey(directory)),
        ),
      ])
      const candidates: string[] = []
      for (const directory of [...serverDirectories, ...sessionDirectories]) {
        const key = pathKey(directory)
        if (closed.has(key) || existing.has(key)) continue
        existing.add(key)
        candidates.push(directory)
      }
      if (candidates.length === 0) return
      batch(() => {
        for (const directory of candidates.slice().reverse()) projects.open(directory)
        if (!projects.last()) projects.touch(candidates[0])
      })
    })
  })

  // V2 does not expose project directory registration yet. Keep the local
  // project cache authoritative instead of calling the legacy V1 endpoints.
  const projectsList = createMemo(() => projects.list().map(enrich))
  const recentlyClosedList = createMemo(() => {
    const known = new Set(sync.data.project.map((project) => pathKey(project.worktree)))
    return projects
      .recentlyClosed()
      .filter((worktree) => known.has(pathKey(worktree)))
      .slice(0, RECENTLY_CLOSED_DISPLAY_LIMIT)
      .map((worktree) => enrich({ worktree, expanded: false }))
  })

  return {
    queryClient,
    sdk,
    sync,
    isLocal,
    projects: {
      ...projects,
      list: projectsList,
      recentlyClosed: recentlyClosedList,
    },
  }
}

export type ServerCtx = ReturnType<typeof createServerCtx>

function isLocalHost(url: string) {
  const host = url.replace(/^https?:\/\//, "").split(":")[0]
  if (host === "localhost" || host === "127.0.0.1") return "local"
}
