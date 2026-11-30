import { authTokenFromCredentials } from "./server"

export type BlackboardEntry = {
  key: string
  value: string
  authorSessionID?: string
  authorAgent?: string
  version: number | string
}

export type PeerInboxMessage = {
  id: string
  fromSessionID: string
  fromAgent?: string
  kind: string
  body: string
  hop: number | string
}

export type TeamChild = {
  id: string
  title: string
  agent?: string
}

export type SessionStatusLike = { type: string }

export function currentAgentTeamsPath(sessionID: string, route: "blackboard" | "inbox") {
  return `/api/session/${encodeURIComponent(sessionID)}/${route}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export function isBlackboardEntry(value: unknown): value is BlackboardEntry {
  return (
    isRecord(value) &&
    typeof value.key === "string" &&
    typeof value.value === "string" &&
    typeof value.version === "number"
  )
}

export function isPeerInboxMessage(value: unknown): value is PeerInboxMessage {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.fromSessionID === "string" &&
    typeof value.kind === "string" &&
    typeof value.body === "string" &&
    typeof value.hop === "number"
  )
}

export function basicAuthHeaders(server: { username?: string; password?: string }) {
  if (!server.password) return undefined
  return {
    Authorization: `Basic ${authTokenFromCredentials({ username: server.username, password: server.password })}`,
  }
}

export function parseDataList<T>(body: unknown, path: string, isItem: (value: unknown) => value is T): T[] {
  const data = isRecord(body) ? body.data : undefined
  if (!Array.isArray(data)) throw new Error(`Invalid response from ${path}: expected a data array`)
  return data.map((item) => {
    if (!isItem(item)) throw new Error(`Invalid response from ${path}: unexpected item`)
    return item
  })
}

export async function fetchCurrentList<T>(input: {
  url: string
  path: string
  server: { username?: string; password?: string }
  fetch: typeof globalThis.fetch
  isItem: (value: unknown) => value is T
}): Promise<T[]> {
  const response = await input.fetch(`${input.url}${input.path}`, { headers: basicAuthHeaders(input.server) })
  if (!response.ok) {
    const status = response.statusText ? `${response.status} ${response.statusText}` : String(response.status)
    throw new Error(`Failed to load ${input.path}: ${status}`)
  }
  return parseDataList<T>(await response.json(), input.path, input.isItem)
}

export function teamChildrenFromSessions(sessions: readonly TeamChild[]): TeamChild[] {
  return sessions.map((session) => ({
    id: session.id,
    title: session.title,
    ...(session.agent === undefined ? {} : { agent: session.agent }),
  }))
}

export function activeStatusMap(input: Record<string, { type: string }>): Record<string, SessionStatusLike> {
  return Object.fromEntries(
    Object.entries(input).map(([sessionID, status]) => [
      sessionID,
      { type: status.type === "running" ? "busy" : status.type },
    ]),
  )
}
