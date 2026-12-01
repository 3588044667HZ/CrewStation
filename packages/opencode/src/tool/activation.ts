const sessions = new Map<string, Set<string>>()
const EMPTY: ReadonlySet<string> = new Set()

export function activate(sessionID: string, ids: readonly string[]) {
  const current = sessions.get(sessionID) ?? new Set<string>()
  for (const id of ids) current.add(id)
  sessions.set(sessionID, current)
}

export function active(sessionID: string): ReadonlySet<string> {
  return sessions.get(sessionID) ?? EMPTY
}

export function clear(sessionID?: string) {
  if (sessionID === undefined) {
    sessions.clear()
    return
  }
  sessions.delete(sessionID)
}
