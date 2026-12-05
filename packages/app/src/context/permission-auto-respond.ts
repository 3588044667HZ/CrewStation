import { base64Decode, base64Encode } from "@crewstation/core/util/encode"

export function acceptKey(sessionID: string, directory?: string) {
  if (!directory) return sessionID
  return `${base64Encode(directory)}/${sessionID}`
}

export function directoryAcceptKey(directory: string) {
  return `${base64Encode(directory)}/*`
}

export const GLOBAL_ACCEPT_KEY = "*"

export function isGlobalAutoAccepting(autoAccept: Record<string, boolean | undefined>) {
  return autoAccept[GLOBAL_ACCEPT_KEY] === true
}

export function applyGlobalAutoAccept(autoAccept: Record<string, boolean>, enabled: boolean) {
  if (!enabled) return {}
  return { ...autoAccept, [GLOBAL_ACCEPT_KEY]: true }
}

export type AutoApproveConfig = {
  global: boolean
  directories: Record<string, boolean>
  sessions: Record<string, boolean>
}

export function toAutoApproveConfig(autoAccept: Record<string, boolean | undefined>): AutoApproveConfig {
  const directories: Record<string, boolean> = {}
  const sessions: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(autoAccept)) {
    if (value === undefined) continue
    if (key === GLOBAL_ACCEPT_KEY) continue
    if (key.endsWith("/*")) {
      const directory = decode(key.slice(0, -2))
      if (directory !== undefined) directories[directory] = value
      continue
    }
    const slash = key.indexOf("/")
    if (slash !== -1) {
      const directory = decode(key.slice(0, slash))
      if (directory !== undefined) sessions[key.slice(slash + 1)] = value
      continue
    }
    sessions[key] = value
  }
  return { global: isGlobalAutoAccepting(autoAccept), directories, sessions }
}

export function fromAutoApproveConfig(value: boolean | AutoApproveConfig | undefined) {
  if (value === true) return { [GLOBAL_ACCEPT_KEY]: true }
  if (!value) return {}
  const result: Record<string, boolean> = {}
  if (value.global) result[GLOBAL_ACCEPT_KEY] = true
  for (const [directory, enabled] of Object.entries(value.directories ?? {})) {
    result[directoryAcceptKey(directory)] = enabled
  }
  for (const [sessionID, enabled] of Object.entries(value.sessions ?? {})) {
    result[sessionID] = enabled
  }
  return result
}

function decode(value: string) {
  try {
    return base64Decode(value)
  } catch {
    return undefined
  }
}

function accepted(autoAccept: Record<string, boolean>, sessionID: string, directory?: string) {
  const key = acceptKey(sessionID, directory)
  return autoAccept[key] ?? autoAccept[sessionID]
}

export function isDirectoryAutoAccepting(autoAccept: Record<string, boolean>, directory: string) {
  if (isGlobalAutoAccepting(autoAccept)) return true
  const key = directoryAcceptKey(directory)
  return autoAccept[key] ?? false
}

function sessionLineage(session: { id: string; parentID?: string }[], sessionID: string) {
  const parent = session.reduce((acc, item) => {
    if (item.parentID) acc.set(item.id, item.parentID)
    return acc
  }, new Map<string, string>())
  const seen = new Set([sessionID])
  const ids = [sessionID]

  for (const id of ids) {
    const parentID = parent.get(id)
    if (!parentID || seen.has(parentID)) continue
    seen.add(parentID)
    ids.push(parentID)
  }

  return ids
}

export function autoRespondsPermission(
  autoAccept: Record<string, boolean>,
  session: { id: string; parentID?: string }[],
  permission: { sessionID: string },
  directory?: string,
) {
  if (isGlobalAutoAccepting(autoAccept)) return true
  const value = sessionAutoAccept(autoAccept, session, permission, directory)
  if (value !== undefined) return value
  return directory ? isDirectoryAutoAccepting(autoAccept, directory) : false
}

export function sessionAutoAccept(
  autoAccept: Record<string, boolean>,
  session: { id: string; parentID?: string }[],
  permission: { sessionID: string },
  directory?: string,
) {
  return sessionLineage(session, permission.sessionID)
    .map((id) => accepted(autoAccept, id, directory))
    .find((item): item is boolean => item !== undefined)
}
