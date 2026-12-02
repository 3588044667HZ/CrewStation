import { parseListenerSnapshot, type ListenerSnapshot } from "./listener-status"

export type SidecarLanConfig = {
  password?: string
  username?: string
}

export type SidecarStartCommand = {
  type: "start"
  token: string
  lan: false | SidecarLanConfig
  userDataPath: string
}

export type SidecarStopCommand = { type: "stop" }

export type SidecarCommand = SidecarStartCommand | SidecarStopCommand

export type SidecarReadyMessage = {
  type: "ready"
  url: string
  token: string
  status: ListenerSnapshot
}

export type SidecarMessage =
  | SidecarReadyMessage
  | { type: "stopped" }
  | { type: "error"; error: { message: string; stack?: string } }

export function parseSidecarCommand(value: unknown): SidecarCommand | undefined {
  if (!value || typeof value !== "object") return
  const command = value as Record<string, unknown>
  if (command.type === "stop") return { type: "stop" }
  if (command.type !== "start") return
  if (typeof command.token !== "string" || command.token.length === 0) return
  if (typeof command.userDataPath !== "string") return
  const lan = parseLan(command.lan)
  if (lan === undefined) return
  return {
    type: "start",
    token: command.token,
    lan,
    userDataPath: command.userDataPath,
  }
}

export function parseSidecarMessage(value: unknown): SidecarMessage | undefined {
  if (!value || typeof value !== "object") return
  const message = value as Record<string, unknown>
  if (message.type === "stopped") return { type: "stopped" }
  if (message.type === "error") {
    if (!message.error || typeof message.error !== "object") return
    const error = message.error as Record<string, unknown>
    if (typeof error.message !== "string") return
    if (error.stack !== undefined && typeof error.stack !== "string") return
    return {
      type: "error",
      error: {
        message: error.message,
        ...(typeof error.stack === "string" ? { stack: error.stack } : {}),
      },
    }
  }
  if (message.type !== "ready") return
  if (typeof message.url !== "string" || message.url.length === 0) return
  if (typeof message.token !== "string" || message.token.length === 0) return
  const status = parseListenerSnapshot(message.status)
  if (!status) return
  return { type: "ready", url: message.url, token: message.token, status }
}

function parseLan(value: unknown): false | SidecarLanConfig | undefined {
  if (value === false) return false
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const input = value as Record<string, unknown>
  if (input.password !== undefined && typeof input.password !== "string") return
  if (input.username !== undefined && typeof input.username !== "string") return
  return {
    ...(typeof input.password === "string" ? { password: input.password } : {}),
    ...(typeof input.username === "string" ? { username: input.username } : {}),
  }
}
