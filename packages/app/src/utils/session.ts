import type { Session } from "@opencode-ai/sdk/v2/client"
import type { SessionInfo } from "./server-api"
import { withTimestampedFallback } from "./session-title"

export type SessionListInput = {
  directory?: string
  parentID?: string | null
  search?: string
  limit?: number
  order?: "asc" | "desc"
}

export type SessionListApi = {
  list(input?: SessionListInput & { cursor?: string }): Promise<{
    data: SessionInfo[]
    cursor: { previous?: string | null; next?: string | null }
  }>
}

export function normalizeSessionInfo(input: SessionInfo | Session): Session {
  if (!("location" in input)) return input
  return {
    id: input.id,
    slug: input.id,
    projectID: input.projectID,
    workspaceID: input.location.workspaceID,
    directory: input.location.directory,
    path: input.subpath,
    parentID: input.parentID,
    cost: input.cost,
    tokens: input.tokens,
    title: withTimestampedFallback(input),
    agent: input.agent,
    model: input.model,
    version: "",
    time: input.time,
    revert: input.revert && {
      messageID: input.revert.messageID,
      partID: input.revert.partID,
      snapshot: input.revert.snapshot,
    },
  }
}

export async function listAllSessions(api: SessionListApi, input: SessionListInput) {
  const load = async (cursor?: string): Promise<Session[]> => {
    const result = await api.list({ ...input, limit: input.limit ?? 100, cursor })
    const sessions = result.data.map(normalizeSessionInfo)
    if (result.data.length === 0 || !result.cursor.next) return sessions
    return [...sessions, ...(await load(result.cursor.next))]
  }
  return load()
}
