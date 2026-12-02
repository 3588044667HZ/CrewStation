import { afterAll, describe, expect, test } from "bun:test"
import { createServer } from "node:http"
import path from "node:path"
import fs from "node:fs/promises"
import os from "node:os"
import { Schema } from "effect"
import { Server } from "@/server/server"

const token = "test-loopback-token"
const lanPassword = "test-lan-password"

const ListenerStatus = Schema.Struct({
  enabled: Schema.Boolean,
  port: Schema.NullOr(Schema.Number),
  url: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})
const ListenersStatus = Schema.Struct({
  loopback: ListenerStatus,
  lan: ListenerStatus,
})
const SessionRef = Schema.Struct({ id: Schema.String })
const SessionRefs = Schema.Array(SessionRef)

// The LAN profile defaults to 4096. A local desktop listener may already own
// that port while tests run, so fall back to an ephemeral port through the
// internal OPENCODE_SERVER_LAN_PORT override.
async function portAvailable(port: number) {
  const probe = createServer()
  const available = await new Promise<boolean>((resolve) => {
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => resolve(true))
  })
  if (available) await new Promise<void>((resolve) => probe.close(() => resolve()))
  return available
}

async function freePort() {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, "0.0.0.0", () => resolve()))
  const address = probe.address()
  const port = typeof address === "object" && address ? address.port : 0
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

const lanPort = (await portAvailable(4096)) ? 4096 : await freePort()
const previousLanPort = process.env.OPENCODE_SERVER_LAN_PORT
process.env.OPENCODE_SERVER_LAN_PORT = String(lanPort)
const lanOrigin = `http://127.0.0.1:${lanPort}`

function base(url: URL) {
  return url.toString().replace(/\/$/, "")
}

function bearer(value = token) {
  return { authorization: `Bearer ${value}` }
}

function basic(password: string, username = "opencode") {
  return { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}` }
}

async function listenerStatus(server: Awaited<ReturnType<typeof Server.start>>) {
  const response = await fetch(`${base(server.loopback.url)}/global/listeners`, { headers: bearer() })
  expect(response.status).toBe(200)
  return Schema.decodeUnknownSync(ListenersStatus)(await response.json())
}

async function expectClosed(origin: string) {
  const closed = await fetch(`${origin}/global/health`, { signal: AbortSignal.timeout(1_000) }).then(
    () => false,
    () => true,
  )
  expect(closed).toBe(true)
}

describe("server listeners", () => {
  const servers: Array<Awaited<ReturnType<typeof Server.start>>> = []
  const directories: string[] = []

  afterAll(async () => {
    for (const server of servers) await server.stop(true).catch(() => undefined)
    for (const directory of directories) await fs.rm(directory, { recursive: true, force: true })
    if (previousLanPort === undefined) delete process.env.OPENCODE_SERVER_LAN_PORT
    else process.env.OPENCODE_SERVER_LAN_PORT = previousLanPort
  })

  async function directory() {
    const value = await fs.mkdtemp(path.join(os.tmpdir(), "opencode-listeners-"))
    directories.push(value)
    return value
  }

  test("LAN stays disabled by default and its port is closed", async () => {
    const server = await Server.start({ token, lan: false })
    servers.push(server)

    const health = await fetch(`${base(server.loopback.url)}/global/health`, { headers: bearer() })
    expect(health.status).toBe(200)

    const status = await listenerStatus(server)
    expect(status.loopback.enabled).toBe(true)
    expect(status.loopback.port).toBeGreaterThan(0)
    expect(status.lan.enabled).toBe(false)
    expect(status.lan.port).toBeNull()

    await expectClosed(lanOrigin)
  })

  test("loopback token and LAN password are isolated", async () => {
    const server = await Server.start({ token, lan: { password: lanPassword } })
    servers.push(server)

    const loopbackToken = await fetch(`${base(server.loopback.url)}/global/health`, { headers: bearer() })
    expect(loopbackToken.status).toBe(200)

    const loopbackPassword = await fetch(`${base(server.loopback.url)}/global/health`, {
      headers: basic(lanPassword),
    })
    expect(loopbackPassword.status).toBe(401)

    const lanPasswordResponse = await fetch(`${lanOrigin}/global/health`, { headers: basic(lanPassword) })
    expect(lanPasswordResponse.status).toBe(200)

    const lanToken = await fetch(`${lanOrigin}/global/health`, { headers: bearer() })
    expect(lanToken.status).toBe(401)

    const lanLoopbackBasic = await fetch(`${lanOrigin}/global/health`, {
      headers: basic(token),
    })
    expect(lanLoopbackBasic.status).toBe(401)

    const lanControl = await fetch(`${lanOrigin}/global/listeners`, { headers: basic(lanPassword) })
    expect(await lanControl.text()).not.toContain('"loopback"')
  })

  test("both listeners share one session store", async () => {
    const server = await Server.start({ token, lan: { password: lanPassword } })
    servers.push(server)
    const cwd = await directory()

    const created = await fetch(`${base(server.loopback.url)}/session?directory=${encodeURIComponent(cwd)}`, {
      method: "POST",
      headers: { ...bearer(), "content-type": "application/json" },
      body: JSON.stringify({ title: "shared listener session" }),
    })
    expect(created.status).toBe(200)
    const session = Schema.decodeUnknownSync(SessionRef)(await created.json())

    const listed = await fetch(`${lanOrigin}/session?directory=${encodeURIComponent(cwd)}`, {
      headers: basic(lanPassword),
    })
    expect(listed.status).toBe(200)
    const sessions = Schema.decodeUnknownSync(SessionRefs)(await listed.json())
    expect(sessions.some((item) => item.id === session.id)).toBe(true)
  })

  test("LAN start and stop does not reset the loopback listener or sessions", async () => {
    const server = await Server.start({ token, lan: false })
    servers.push(server)
    const cwd = await directory()

    const created = await fetch(`${base(server.loopback.url)}/session?directory=${encodeURIComponent(cwd)}`, {
      method: "POST",
      headers: { ...bearer(), "content-type": "application/json" },
      body: JSON.stringify({ title: "survives LAN lifecycle" }),
    })
    expect(created.status).toBe(200)
    const session = Schema.decodeUnknownSync(SessionRef)(await created.json())

    const started = await fetch(`${base(server.loopback.url)}/global/listeners/lan`, {
      method: "POST",
      headers: { ...bearer(), "content-type": "application/json" },
      body: JSON.stringify({ password: lanPassword }),
    })
    expect(started.status).toBe(200)
    const lan = Schema.decodeUnknownSync(ListenerStatus)(await started.json())
    expect(lan.enabled).toBe(true)
    expect(lan.port).toBe(lanPort)

    const lanSessions = await fetch(`${lanOrigin}/session?directory=${encodeURIComponent(cwd)}`, {
      headers: basic(lanPassword),
    })
    expect(lanSessions.status).toBe(200)
    expect(Schema.decodeUnknownSync(SessionRefs)(await lanSessions.json()).some((item) => item.id === session.id)).toBe(
      true,
    )

    const stopped = await fetch(`${base(server.loopback.url)}/global/listeners/lan`, {
      method: "DELETE",
      headers: bearer(),
    })
    expect(stopped.status).toBe(200)
    expect(Schema.decodeUnknownSync(ListenerStatus)(await stopped.json()).enabled).toBe(false)
    await expectClosed(lanOrigin)

    const stillUp = await fetch(`${base(server.loopback.url)}/global/health`, { headers: bearer() })
    expect(stillUp.status).toBe(200)

    const loopbackSessions = await fetch(`${base(server.loopback.url)}/session?directory=${encodeURIComponent(cwd)}`, {
      headers: bearer(),
    })
    expect(loopbackSessions.status).toBe(200)
    expect(
      Schema.decodeUnknownSync(SessionRefs)(await loopbackSessions.json()).some((item) => item.id === session.id),
    ).toBe(true)
  })

  test("LAN port failures are reported without killing loopback", async () => {
    const blocker = createServer()
    await new Promise<void>((resolve, reject) => {
      blocker.once("error", reject)
      blocker.listen(lanPort, "0.0.0.0", () => resolve())
    })
    try {
      const server = await Server.start({ token, lan: { password: lanPassword } })
      servers.push(server)
      const status = await listenerStatus(server)
      expect(status.loopback.enabled).toBe(true)
      expect(status.lan.enabled).toBe(false)
      expect(status.lan.error).toBeTruthy()

      const health = await fetch(`${base(server.loopback.url)}/global/health`, { headers: bearer() })
      expect(health.status).toBe(200)
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }
  })
})
