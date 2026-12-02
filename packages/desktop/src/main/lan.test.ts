import { afterEach, describe, expect, test } from "bun:test"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createLanAccess } from "./lan"
import { LAN_ACCESS_ENABLED_KEY, LAN_ACCESS_PASSWORD_KEY } from "./store-keys"

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

type Call = {
  method: string
  url: string
  authorization: string | undefined
  body: string
}

function memoryStore(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial))
  return {
    get: (key: string) => values.get(key),
    set: (key: string, value: unknown) => values.set(key, value),
  }
}

const encryption = {
  available: () => true,
  encrypt: (value: string) => Buffer.from(value).toString("base64"),
  decrypt: (value: string) => Buffer.from(value, "base64").toString("utf8"),
}

const logger = {
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

function listen(handler: (request: IncomingMessage, response: ServerResponse, body: string) => void) {
  const calls: Call[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8")
      calls.push({
        method: request.method ?? "GET",
        url: request.url ?? "/",
        authorization: request.headers.authorization,
        body,
      })
      handler(request, response, body)
    })
  })
  return new Promise<{ url: string; calls: Call[] }>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (typeof address !== "object" || !address) {
        reject(new Error("Failed to bind test server"))
        return
      }
      cleanups.unshift(
        () =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
      )
      resolve({ url: `http://127.0.0.1:${address.port}`, calls })
    })
  })
}

function lanStatus(enabled: boolean, error: string | null = null) {
  return {
    enabled,
    hostname: enabled ? "0.0.0.0" : null,
    port: enabled ? 4096 : null,
    url: enabled ? "http://0.0.0.0:4096" : null,
    error,
  }
}

function snapshot(enabled: boolean, error: string | null = null) {
  return {
    loopback: {
      enabled: true,
      hostname: "127.0.0.1",
      port: 54321,
      url: "http://127.0.0.1:54321",
      error: null,
    },
    lan: lanStatus(enabled, error),
  }
}

describe("lan access controller", () => {
  test("starts LAN through the loopback listener API with the internal token", async () => {
    const store = memoryStore()
    let enabled = false
    const server = await listen((request, response, body) => {
      if (request.method === "GET" && request.url === "/global/listeners") {
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify(snapshot(enabled)))
        return
      }
      if (request.method === "POST" && request.url === "/global/listeners/lan") {
        const payload: unknown = JSON.parse(body)
        const password = payload && typeof payload === "object" && "password" in payload ? payload.password : undefined
        expect(password).toBe("good-password")
        enabled = true
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify(lanStatus(true)))
        return
      }
      response.writeHead(404)
      response.end()
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
    await lanAccess.attach({ url: server.url, token: "loopback-token" })

    const status = await lanAccess.set({ enabled: true, password: "good-password" })

    expect(status.enabled).toBe(true)
    expect(status.running).toBe(true)
    expect(status.port).toBe(4096)
    expect(store.get(LAN_ACCESS_ENABLED_KEY)).toBe(true)
    expect(String(store.get(LAN_ACCESS_PASSWORD_KEY)).startsWith("encrypted:")).toBe(true)
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]?.authorization).toBe("Bearer loopback-token")
  })

  test("stops LAN through the loopback listener API", async () => {
    const store = memoryStore()
    const server = await listen((request, response) => {
      if (request.method === "DELETE" && request.url === "/global/listeners/lan") {
        response.writeHead(200, { "content-type": "application/json" })
        response.end(JSON.stringify(lanStatus(false)))
        return
      }
      response.writeHead(404)
      response.end()
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
    await lanAccess.attach({ url: server.url, token: "loopback-token" })

    const status = await lanAccess.set({ enabled: false, password: "good-password" })

    expect(status.enabled).toBe(false)
    expect(status.running).toBe(false)
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]?.authorization).toBe("Bearer loopback-token")
  })

  test("reads listener state and never uses the LAN password for loopback auth", async () => {
    const store = memoryStore({
      [LAN_ACCESS_ENABLED_KEY]: true,
      [LAN_ACCESS_PASSWORD_KEY]: "encrypted:" + encryption.encrypt("stored-password"),
    })
    const server = await listen((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify(snapshot(true)))
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
    await lanAccess.attach({ url: server.url, token: "loopback-token" })

    const status = await lanAccess.get()

    expect(status.enabled).toBe(true)
    expect(status.password).toBe("stored-password")
    expect(status.running).toBe(true)
    expect(status.port).toBe(4096)
    expect(server.calls[0]?.authorization).toBe("Bearer loopback-token")
  })

  test("rejects short passwords before calling the server", async () => {
    const store = memoryStore()
    const server = await listen((_request, response) => {
      response.writeHead(500)
      response.end()
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
    await lanAccess.attach({ url: server.url, token: "loopback-token" })

    const status = await lanAccess.set({ enabled: true, password: "short" })

    expect(status.error).toContain("at least")
    expect(server.calls).toHaveLength(0)
  })

  test("surfaces listener errors without losing the stored setting", async () => {
    const store = memoryStore()
    const server = await listen((_request, response) => {
      response.writeHead(400, { "content-type": "application/json" })
      response.end(JSON.stringify({ message: "LAN password is required" }))
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
    await lanAccess.attach({ url: server.url, token: "loopback-token" })

    const status = await lanAccess.set({ enabled: true, password: "good-password" })

    expect(status.error).toBe("LAN password is required")
    expect(status.enabled).toBe(true)
  })

  test("passes enabled LAN settings to the embedded server on startup", () => {
    const store = memoryStore({
      [LAN_ACCESS_ENABLED_KEY]: true,
      [LAN_ACCESS_PASSWORD_KEY]: "encrypted:" + encryption.encrypt("stored-password"),
    })
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })

    expect(lanAccess.initial()).toEqual({
      enabled: true,
      lan: { password: "stored-password", username: "opencode" },
    })
  })

  test("does not start LAN on startup when disabled", () => {
    const store = memoryStore()
    const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })

    expect(lanAccess.initial()).toEqual({ enabled: false, lan: false })
  })
})

test("does not generate a replacement password when a legacy encrypted secret cannot decrypt", async () => {
  const badEncryption = {
    ...encryption,
    decrypt: () => {
      throw new Error("safeStorage cannot decrypt this profile")
    },
  }
  const store = memoryStore({
    [LAN_ACCESS_ENABLED_KEY]: true,
    [LAN_ACCESS_PASSWORD_KEY]: "encrypted:legacy-ciphertext",
  })
  const lanAccess = createLanAccess(logger, { store: () => store, encryption: badEncryption, fetch })

  expect(lanAccess.initial()).toEqual({ enabled: true, lan: false })
  expect(store.get(LAN_ACCESS_PASSWORD_KEY)).toBe("encrypted:legacy-ciphertext")

  await lanAccess.attach({ url: "http://127.0.0.1:1", token: "loopback-token" })
  const status = await lanAccess.get()
  expect(status.error).toContain("could not be decrypted")
  expect(store.get(LAN_ACCESS_PASSWORD_KEY)).toBe("encrypted:legacy-ciphertext")

  const blocked = await lanAccess.set({ enabled: true, password: "" })
  expect(blocked.error).toContain("could not be decrypted")
  expect(store.get(LAN_ACCESS_PASSWORD_KEY)).toBe("encrypted:legacy-ciphertext")
})

test("recovers after the user re-enters a LAN password", async () => {
  const badEncryption = {
    ...encryption,
    decrypt: () => {
      throw new Error("safeStorage cannot decrypt this profile")
    },
  }
  const store = memoryStore({
    [LAN_ACCESS_ENABLED_KEY]: true,
    [LAN_ACCESS_PASSWORD_KEY]: "encrypted:legacy-ciphertext",
  })
  const server = await listen((request, response) => {
    if (request.method === "POST" && request.url === "/global/listeners/lan") {
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify(lanStatus(true)))
      return
    }
    response.writeHead(404)
    response.end()
  })
  const lanAccess = createLanAccess(logger, { store: () => store, encryption, fetch })
  await lanAccess.attach({ url: server.url, token: "loopback-token" })

  const status = await lanAccess.set({ enabled: true, password: "new-password" })
  expect(status.enabled).toBe(true)
  expect(status.running).toBe(true)
  expect(String(store.get(LAN_ACCESS_PASSWORD_KEY))).toStartWith("encrypted:")
})
