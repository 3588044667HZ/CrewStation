import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createServer } from "node:http"
import {
  authFromToken,
  authTokenFromCredentials,
  authorizationForServer,
  createSdkForServer,
  createServerRequest,
} from "./server"

describe("authFromToken", () => {
  test("decodes basic auth credentials from auth_token", () => {
    expect(authFromToken(btoa("kit:secret"))).toEqual({ username: "kit", password: "secret" })
  })

  test("defaults blank username to opencode", () => {
    expect(authFromToken(btoa(":secret"))).toEqual({ username: "opencode", password: "secret" })
  })

  test("ignores malformed tokens", () => {
    expect(authFromToken("not base64")).toBeUndefined()
    expect(authFromToken(btoa("missing-separator"))).toBeUndefined()
  })
})

describe("authTokenFromCredentials", () => {
  test("encodes credentials with the default username", () => {
    expect(authTokenFromCredentials({ password: "secret" })).toBe(btoa("opencode:secret"))
  })
})

const loopbackToken = "loopback-token"
const lanAuth = { type: "basic" as const, username: "opencode", password: "lan-secret" }
const lanAuthorization = `Basic ${btoa(`${lanAuth.username}:${lanAuth.password}`)}`

describe("server auth modes", () => {
  let server: ReturnType<typeof createServer>
  let base: string

  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname
      const authorization = request.headers.authorization
      const json = (body: unknown) => {
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify(body))
      }
      const unauthorized = () => {
        response.writeHead(401, { "content-type": "text/plain" })
        response.end("unauthorized")
      }
      if (path === "/loopback/health") {
        if (authorization !== `Bearer ${loopbackToken}`) return unauthorized()
        return json({ healthy: true, scheme: "token" })
      }
      if (path === "/lan/health") {
        if (authorization !== lanAuthorization) return unauthorized()
        return json({ healthy: true, scheme: "basic" })
      }
      if (path === "/global/health") {
        if (authorization === `Bearer ${loopbackToken}`) return json({ healthy: true, scheme: "token" })
        if (authorization === lanAuthorization) return json({ healthy: true, scheme: "basic" })
        return unauthorized()
      }
      response.writeHead(404)
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Server did not bind a port")
    base = `http://127.0.0.1:${address.port}`
  })

  afterAll(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  )

  test("builds bearer authorization headers for token connections", () => {
    expect(authorizationForServer({ url: base, auth: { type: "token", token: loopbackToken } })).toBe(
      `Bearer ${loopbackToken}`,
    )
    expect(authorizationForServer({ url: base, auth: lanAuth })).toBe(lanAuthorization)
    expect(authorizationForServer({ url: base })).toBeUndefined()
  })

  test("authenticates token connections with a bearer token", async () => {
    const request = createServerRequest({ url: base, auth: { type: "token", token: loopbackToken } }, Bun.fetch)

    expect(await request({ path: "/loopback/health" })).toEqual({ healthy: true, scheme: "token" })
  })

  test("authenticates password connections with basic auth", async () => {
    const request = createServerRequest({ url: base, auth: lanAuth }, Bun.fetch)

    expect(await request({ path: "/lan/health" })).toEqual({ healthy: true, scheme: "basic" })
  })

  test("reads legacy persisted credentials as basic auth", async () => {
    const request = createServerRequest({ url: base, username: "opencode", password: "lan-secret" }, Bun.fetch)

    expect(await request({ path: "/lan/health" })).toEqual({ healthy: true, scheme: "basic" })
  })

  test("does not let loopback tokens authorize the LAN listener", async () => {
    const request = createServerRequest({ url: base, auth: { type: "token", token: loopbackToken } }, Bun.fetch)

    await expect(request({ path: "/lan/health" })).rejects.toThrow("unauthorized")
  })

  test("does not let LAN credentials authorize the loopback listener", async () => {
    const request = createServerRequest({ url: base, auth: lanAuth }, Bun.fetch)

    await expect(request({ path: "/loopback/health" })).rejects.toThrow("unauthorized")
  })

  test("fails unauthenticated requests", async () => {
    const request = createServerRequest({ url: base }, Bun.fetch)

    await expect(request({ path: "/loopback/health" })).rejects.toThrow("unauthorized")
    await expect(request({ path: "/lan/health" })).rejects.toThrow("unauthorized")
  })

  test("applies the connection auth selection to sdk requests", async () => {
    const token = createSdkForServer({
      server: { url: base, auth: { type: "token", token: loopbackToken } },
      fetch: Bun.fetch,
      throwOnError: true,
    })
    const basic = createSdkForServer({
      server: { url: base, auth: lanAuth },
      fetch: Bun.fetch,
      throwOnError: true,
    })

    expect((await token.global.health()).data).toMatchObject({ scheme: "token" })
    expect((await basic.global.health()).data).toMatchObject({ scheme: "basic" })
  })
})
