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

export type TeamTaskRow = {
  id: string
  subject: string
  description: string
  status: "pending" | "in_progress" | "completed"
  owner?: string
  blockedBy: string[]
  evidence?: string
  version: number
}

export type TeamChild = {
  id: string
  title: string
  agent?: string
}

export type SessionStatusLike = { type: string }

export function teamChildrenFromSessions(sessions: readonly TeamChild[]): TeamChild[] {
  return sessions.map((session) => ({
    id: session.id,
    title: session.title,
    ...(session.agent === undefined ? {} : { agent: session.agent }),
  }))
}
