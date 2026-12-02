import type { LanAccessInput, LanAccessStatus } from "@crewstation/app"

import { generatePassword, passwordError } from "./lan-settings"
import { lanUrls, parseListenerSnapshot, parseListenerStatus, type ListenerStatus } from "./listener-status"
import { LAN_ACCESS_ENABLED_KEY, LAN_ACCESS_PASSWORD_KEY } from "./store-keys"

const ENCRYPTED_PREFIX = "encrypted:"
const PLAIN_PREFIX = "plain:"
const LISTENERS_PATH = "/global/listeners"
const LAN_PATH = "/global/listeners/lan"
const REQUEST_TIMEOUT_MS = 5000
const LAN_USERNAME = "opencode"
const DECRYPT_RECOVERY_ERROR =
  "LAN password could not be decrypted after upgrading. Re-enter the LAN password to enable LAN access again."

type Store = {
  get(key: string): unknown
  set(key: string, value: unknown): void
}

type Encryption = {
  available(): boolean
  encrypt(value: string): string
  decrypt(value: string): string
}

export type LanAccessDeps = {
  store: () => Store
  encryption: Encryption
  fetch?: typeof fetch
  timeoutMs?: number
}

type LanAccessLogger = {
  log: (message: string, meta?: unknown) => void
  warn: (message: string, meta?: unknown) => void
  error: (message: string, meta?: unknown) => void
}

type Target = {
  url: string
  token: string
}

export type LanAccessController = ReturnType<typeof createLanAccess>

export function createLanAccess(log: LanAccessLogger, deps: LanAccessDeps) {
  const fetcher = deps.fetch ?? fetch
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS
  let target: Target | undefined
  let plainPasswordWarning = false
  let decryptErrorLogged = false
  let pending: Promise<unknown> = Promise.resolve()

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = pending.then(task, task)
    pending = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  const encryptionAvailable = () => {
    try {
      return deps.encryption.available()
    } catch {
      return false
    }
  }

  const readPassword = (raw: unknown): { password: string; decryptFailed: boolean } => {
    if (typeof raw !== "string" || raw.length === 0) return { password: "", decryptFailed: false }
    if (raw.startsWith(PLAIN_PREFIX)) return { password: raw.slice(PLAIN_PREFIX.length), decryptFailed: false }
    if (!raw.startsWith(ENCRYPTED_PREFIX)) return { password: raw, decryptFailed: false }
    if (!encryptionAvailable()) {
      log.error("lan access password is encrypted but OS encryption is unavailable")
      return { password: "", decryptFailed: true }
    }
    try {
      return { password: deps.encryption.decrypt(raw.slice(ENCRYPTED_PREFIX.length)), decryptFailed: false }
    } catch (error) {
      if (!decryptErrorLogged) {
        decryptErrorLogged = true
        log.error("failed to decrypt lan access password", { error: describe(error) })
      }
      return { password: "", decryptFailed: true }
    }
  }

  const writePassword = (password: string) => {
    const store = deps.store()
    if (!password) {
      store.set(LAN_ACCESS_PASSWORD_KEY, "")
      return
    }
    if (encryptionAvailable()) {
      try {
        store.set(LAN_ACCESS_PASSWORD_KEY, ENCRYPTED_PREFIX + deps.encryption.encrypt(password))
        return
      } catch (error) {
        log.warn("failed to encrypt lan access password", { error: describe(error) })
      }
    }
    if (!plainPasswordWarning) {
      plainPasswordWarning = true
      log.warn("lan access password stored without OS encryption because safeStorage is unavailable")
    }
    store.set(LAN_ACCESS_PASSWORD_KEY, PLAIN_PREFIX + password)
  }

  const readState = () => {
    const store = deps.store()
    const password = readPassword(store.get(LAN_ACCESS_PASSWORD_KEY))
    return {
      enabled: store.get(LAN_ACCESS_ENABLED_KEY) === true,
      password: password.password,
      decryptFailed: password.decryptFailed,
    }
  }

  const writeState = (enabled: boolean, password: string) => {
    deps.store().set(LAN_ACCESS_ENABLED_KEY, enabled)
    writePassword(password)
  }

  const ensurePassword = (enabled: boolean, password: string, decryptFailed: boolean) => {
    if (!enabled || password || decryptFailed) return password
    const generated = generatePassword()
    writePassword(generated)
    return generated
  }

  const status = (
    enabled: boolean,
    password: string,
    lan?: ListenerStatus,
    error?: string,
  ): LanAccessStatus => {
    const port = lan?.port ?? undefined
    const failure = error ?? lan?.error ?? undefined
    return {
      enabled,
      password,
      running: lan?.enabled ?? false,
      ...(port === undefined ? {} : { port }),
      urls: port === undefined ? [] : lanUrls(port),
      ...(failure ? { error: failure } : {}),
    }
  }

  const request = async (path: string, init?: RequestInit) => {
    if (!target) throw new Error("Embedded server is not running")
    const response = await fetcher(new URL(path, target.url), {
      ...init,
      headers: {
        authorization: `Bearer ${target.token}`,
        ...(init?.body === undefined ? {} : { "content-type": "application/json" }),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(await requestError(response))
    return response.json()
  }

  const readLan = async () => {
    const snapshot = parseListenerSnapshot(await request(LISTENERS_PATH))
    if (!snapshot) throw new Error("Invalid listener status response")
    return snapshot.lan
  }

  const apply = async (enabled: boolean, password: string) => {
    try {
      const lan = parseListenerStatus(
        await request(LAN_PATH, {
          method: enabled ? "POST" : "DELETE",
          ...(enabled ? { body: JSON.stringify({ password, username: LAN_USERNAME }) } : {}),
        }),
      )
      if (!lan) return { error: "Invalid LAN listener response" }
      return { lan }
    } catch (error) {
      const message = describe(error)
      log.error("failed to update lan listener", { error: message })
      return { error: message }
    }
  }

  const initial = () => {
    const state = readState()
    const password = ensurePassword(state.enabled, state.password, state.decryptFailed)
    return {
      enabled: state.enabled,
      lan: state.enabled && password ? { password, username: LAN_USERNAME } : (false as const),
    }
  }

  const attach = (input: Target) =>
    serial(async () => {
      target = { url: input.url.replace(/\/+$/, ""), token: input.token }
    })

  const get = () =>
    serial(async () => {
      const state = readState()
      const password = ensurePassword(state.enabled, state.password, state.decryptFailed)
      if (state.decryptFailed) return status(state.enabled, password, undefined, DECRYPT_RECOVERY_ERROR)
      if (!target) return status(state.enabled, password, undefined, "Embedded server is not running")
      try {
        return status(state.enabled, password, await readLan())
      } catch (error) {
        return status(state.enabled, password, undefined, describe(error))
      }
    })

  const set = (input: LanAccessInput) =>
    serial(async () => {
      const state = readState()
      if (!input || typeof input.enabled !== "boolean" || typeof input.password !== "string") {
        return status(state.enabled, state.password, undefined, "Invalid LAN access settings")
      }
      if (input.enabled && !input.password && state.decryptFailed) {
        return status(state.enabled, state.password, undefined, DECRYPT_RECOVERY_ERROR)
      }
      const password = input.enabled && !input.password ? generatePassword() : input.password
      if (input.enabled) {
        const error = passwordError(password)
        if (error) return status(state.enabled, state.password, undefined, error)
      }
      writeState(input.enabled, password)
      const result = await apply(input.enabled, password)
      return status(input.enabled, password, result.lan, result.error)
    })

  return {
    initial,
    attach,
    get,
    set,
    stop: () =>
      serial(async () => {
        target = undefined
      }),
  }
}

async function requestError(response: Response) {
  const body = await response.json().catch(() => undefined)
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const message = "message" in body ? body.message : undefined
    if (typeof message === "string" && message) return message
  }
  return `Listener request failed (${response.status})`
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
