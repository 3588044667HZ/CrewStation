import { createOpencodeClient } from "@opencode-ai/sdk/v2/client"
import { ServerConnection } from "@/context/server"
import type { ServerApiRequest } from "@/utils/server-api"
import { decode64 } from "@/utils/base64"

export function authTokenFromCredentials(input: { username?: string; password: string }) {
  return btoa(`${input.username ?? "opencode"}:${input.password}`)
}

export function authFromToken(token: string | null) {
  const decoded = decode64(token ?? undefined)
  if (!decoded) return
  const separator = decoded.indexOf(":")
  if (separator === -1) return
  return {
    username: decoded.slice(0, separator) || "opencode",
    password: decoded.slice(separator + 1),
  }
}

export function createServerRequest(
  server: ServerConnection.HttpBase,
  fetcher: typeof globalThis.fetch = globalThis.fetch,
): ServerApiRequest {
  return async (input) => {
    const url = new URL(input.path, server.url)
    for (const [key, value] of Object.entries(input.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    const headers: Record<string, string> = {}
    if (input.directory) headers["x-opencode-directory"] = encodeURIComponent(input.directory)
    const authorization = authorizationForServer(server)
    if (authorization) headers.Authorization = authorization
    if (input.body !== undefined) headers["Content-Type"] = "application/json"
    const response = await fetcher(url, {
      method: input.method ?? "GET",
      headers,
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
    })
    if (!response.ok) {
      const message = await response.text().catch(() => "")
      throw new Error(message || `Request failed with status ${response.status}`)
    }
    if (response.status === 204) return undefined
    return response.json()
  }
}

export function authorizationForServer(server: ServerConnection.HttpBase) {
  const auth = ServerConnection.authOf(server)
  if (!auth) return
  if (auth.type === "token") return `Bearer ${auth.token}`
  return `Basic ${authTokenFromCredentials(auth)}`
}

export function authHeadersForServer(server: ServerConnection.HttpBase) {
  const authorization = authorizationForServer(server)
  if (!authorization) return
  return { Authorization: authorization }
}

export function createSdkForServer({
  server,
  ...config
}: Omit<NonNullable<Parameters<typeof createOpencodeClient>[0]>, "baseUrl"> & {
  server: ServerConnection.HttpBase
}) {
  return createOpencodeClient({
    ...config,
    headers: {
      ...(config.headers instanceof Headers ? Object.fromEntries(config.headers.entries()) : config.headers),
      ...authHeadersForServer(server),
    },
    baseUrl: server.url,
  })
}
