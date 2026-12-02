import { base64Encode } from "@crewstation/core/util/encode"
import { expect, test } from "@playwright/test"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/OpenCode/ServerV1Boundary"
const projectID = "proj_server_v1_boundary"
const sessionID = "ses_server_v1_boundary"
const title = "Server V1 boundary"
const server = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`

test("uses V1 project and session endpoints without desktop cockpit requests", async ({ page }) => {
  const requests: URL[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin === new URL(server).origin) requests.push(url)
  })

  await mockOpenCodeServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "server-v1-boundary",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: "opencode",
          name: "OpenCode",
          models: { test: { id: "test", name: "Test", limit: { context: 200_000 } } },
        },
      ],
      connected: ["opencode"],
      default: { providerID: "opencode", modelID: "test" },
    },
    sessions: [
      {
        id: sessionID,
        slug: "server-v1-boundary",
        projectID,
        directory,
        title,
        version: "dev",
        time: { created: 1700000000000, updated: 1700000000000 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript((directory) => {
    localStorage.setItem(
      "opencode.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: directory, expanded: true }] },
        lastProject: { local: directory },
      }),
    )
  }, directory)

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)

  await expect.poll(() => requestPaths(requests).includes("/project/current")).toBe(true)
  await expect.poll(() => requestPaths(requests).includes(`/session/${sessionID}`)).toBe(true)

  const paths = requestPaths(requests)
  expect(paths.filter((path) => path === "/api" || path.startsWith("/api/"))).toEqual([])
  expect(paths.filter((path) => path === "/__cockpit/projects")).toEqual([])
})

function requestPaths(requests: URL[]) {
  return [...new Set(requests.map((url) => url.pathname))]
}
