import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { HttpClient, HttpClientRequest } from "effect/unstable/http"
import { cliIt } from "../lib/cli-process"

const username = "test-user"
const password = "test-password"
const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`

describe("V1 backup and reference routes", () => {
  cliIt.live(
    "require auth and serve V1 backup/reference data",
    ({ home, opencode }) =>
      Effect.gen(function* () {
        const server = yield* opencode.serve({
          env: { OPENCODE_SERVER_USERNAME: username, OPENCODE_SERVER_PASSWORD: password },
        })
        const client = yield* HttpClient.HttpClient
        const directory = encodeURIComponent(home)
        const referenceURL = `${server.url}/reference?directory=${directory}`

        const unauthorizedReference = yield* client.get(referenceURL)
        expect(unauthorizedReference.status).toBe(401)

        const unauthorizedBackup = yield* client.get(`${server.url}/backup/status`)
        expect(unauthorizedBackup.status).toBe(401)

        const unauthorizedRun = yield* client.post(`${server.url}/backup/run`)
        expect(unauthorizedRun.status).toBe(401)

        const authorized = (url: string) =>
          client.execute(HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader("authorization", authorization)))

        const references = yield* authorized(referenceURL)
        expect(references.status).toBe(200)
        expect(yield* references.json).toEqual([])

        const backup = yield* authorized(`${server.url}/backup/status`)
        expect(backup.status).toBe(200)
        const status = (yield* backup.json) as { running: boolean; configured: boolean }
        expect(status.running).toBe(false)
        expect(status.configured).toBe(false)

        const snapshots = yield* authorized(`${server.url}/backup/snapshots?limit=1`)
        expect(snapshots.status).toBe(400)
      }),
    60_000,
  )
})
