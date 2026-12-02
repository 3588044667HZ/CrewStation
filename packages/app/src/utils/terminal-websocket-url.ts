import type { ServerConnection } from "@/context/server"
import { authTokenFromCredentials } from "@/utils/server"

export function terminalWebSocketURL(input: {
  url: string
  id: string
  directory: string
  cursor: number
  ticket?: string
  sameOrigin?: boolean
  auth?: ServerConnection.Auth
  authToken?: boolean
}) {
  const next = new URL(`${input.url}/pty/${input.id}/connect`)
  next.searchParams.set("directory", input.directory)
  next.searchParams.set("cursor", String(input.cursor))
  next.protocol = next.protocol === "https:" ? "wss:" : "ws:"
  if (input.ticket) {
    next.searchParams.set("ticket", input.ticket)
    return next
  }
  if (input.auth?.type === "token") {
    next.searchParams.set("access_token", input.auth.token)
    return next
  }
  if (input.auth?.type === "basic" && (!input.sameOrigin || input.authToken)) {
    next.searchParams.set("auth_token", authTokenFromCredentials(input.auth))
  }
  return next
}
