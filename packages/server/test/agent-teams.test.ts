import { expect, test } from "bun:test"
import { Context, Effect, Layer } from "effect"
import path from "node:path"
import { tmpdir } from "node:os"
import { mkdtemp, rm } from "node:fs/promises"

test("serves blackboard and inbox for a session tree", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "opencode-agent-teams-"))
  const filename = path.join(dir, "server.sqlite")
  const previousDB = process.env.OPENCODE_DB
  const previousPassword = process.env.OPENCODE_SERVER_PASSWORD
  process.env.OPENCODE_DB = filename
  process.env.OPENCODE_SERVER_PASSWORD = ""

  try {
    const { Database } = await import("@opencode-ai/core/database/database")
    const { ProjectV2 } = await import("@opencode-ai/core/project")
    const { ProjectTable } = await import("@opencode-ai/core/project/sql")
    const { AbsolutePath } = await import("@opencode-ai/core/schema")
    const { SessionV2 } = await import("@opencode-ai/core/session")
    const { AgentMessageTable, BlackboardTable, SessionTable } = await import("@opencode-ai/core/session/sql")
    const dbLayer = Database.layerFromPath(filename)
    const root = SessionV2.ID.make("ses_http_root")
    const child = SessionV2.ID.make("ses_http_child")

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        yield* db
          .insert(ProjectTable)
          .values({ id: ProjectV2.ID.global, worktree: AbsolutePath.make(dir), sandboxes: [] })
          .run()
        yield* db
          .insert(SessionTable)
          .values([
            {
              id: root,
              project_id: ProjectV2.ID.global,
              slug: "root",
              directory: dir,
              title: "root",
              version: "test",
            },
            {
              id: child,
              project_id: ProjectV2.ID.global,
              parent_id: root,
              slug: "child",
              directory: dir,
              title: "child",
              version: "test",
            },
          ])
          .run()
        yield* db
          .insert(BlackboardTable)
          .values({
            root_session_id: root,
            key: "shared",
            value: "value",
            author_agent: "build",
            version: 1,
            time_created: 1,
            time_updated: 2,
          })
          .run()
        yield* db
          .insert(AgentMessageTable)
          .values({
            id: "msg_http",
            root_session_id: root,
            from_session_id: root,
            to_session_id: child,
            kind: "note",
            body: "hello",
            hop: 1,
            status: "queued",
            time_created: 3,
          })
          .run()
      }).pipe(Effect.provide(dbLayer)),
    )
    const { createRoutes } = await import("../src/routes")
    const { HttpRouter, HttpServer } = await import("effect/unstable/http")
    const server = HttpRouter.toWebHandler(createRoutes().pipe(Layer.provide(HttpServer.layerServices)), {
      disableLogger: true,
    })
    // @ts-expect-error The web handler supplies request-scoped context; direct calls only need the Request.
    const handle = (request: Request) => server.handler(request, Context.empty())
    try {
      const board = await handle(new Request(`http://localhost/api/session/${child}/blackboard`))
      expect(board.status).toBe(200)
      expect(await board.json()).toMatchObject({
        data: [{ rootSessionID: root, key: "shared", value: "value", authorAgent: "build", version: 1 }],
      })

      const inbox = await handle(new Request(`http://localhost/api/session/${child}/inbox?unread=true&limit=5`))
      expect(inbox.status).toBe(200)
      expect(await inbox.json()).toMatchObject({
        data: [{ id: "msg_http", rootSessionID: root, toSessionID: child, body: "hello", status: "queued" }],
      })

      const children = await handle(new Request(`http://localhost/api/session?parentID=${root}`))
      expect(children.status).toBe(200)
      expect(await children.json()).toMatchObject({ data: [{ id: child, parentID: root }] })

      const roots = await handle(new Request("http://localhost/api/session?parentID=null"))
      expect(roots.status).toBe(200)
      expect(await roots.json()).toMatchObject({ data: [{ id: root }] })

      const created = await handle(
        new Request("http://localhost/api/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: "ses_http_created", parentID: child }),
        }),
      )
      expect(created.status).toBe(200)
      expect(await created.json()).toMatchObject({
        data: { id: "ses_http_created", parentID: child, location: { directory: dir } },
      })

      const grandchildren = await handle(new Request(`http://localhost/api/session?parentID=${child}`))
      expect(grandchildren.status).toBe(200)
      expect(await grandchildren.json()).toMatchObject({ data: [{ id: "ses_http_created", parentID: child }] })

      const missingParent = await handle(
        new Request("http://localhost/api/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: "ses_http_orphan", parentID: "ses_http_missing_parent" }),
        }),
      )
      expect(missingParent.status).toBe(404)

      const missing = await handle(new Request("http://localhost/api/session/ses_http_missing/blackboard"))
      expect(missing.status).toBe(404)
    } finally {
      await server.dispose()
    }
  } finally {
    if (previousDB === undefined) delete process.env.OPENCODE_DB
    else process.env.OPENCODE_DB = previousDB
    if (previousPassword === undefined) delete process.env.OPENCODE_SERVER_PASSWORD
    else process.env.OPENCODE_SERVER_PASSWORD = previousPassword
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
})
