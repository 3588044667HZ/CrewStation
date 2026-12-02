import { networkInterfaces, type NetworkInterfaceInfo } from "node:os"

export type ListenerStatus = {
  enabled: boolean
  hostname: string | null
  port: number | null
  url: string | null
  error: string | null
}

export type ListenerSnapshot = {
  loopback: ListenerStatus
  lan: ListenerStatus
}

export function parseListenerStatus(value: unknown): ListenerStatus | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const status = value as Record<string, unknown>
  if (typeof status.enabled !== "boolean") return
  if (status.hostname !== null && typeof status.hostname !== "string") return
  if (status.port !== null && typeof status.port !== "number") return
  if (status.url !== null && typeof status.url !== "string") return
  if (status.error !== null && typeof status.error !== "string") return
  return {
    enabled: status.enabled,
    hostname: status.hostname,
    port: status.port,
    url: status.url,
    error: status.error,
  }
}

export function parseListenerSnapshot(value: unknown): ListenerSnapshot | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const snapshot = value as Record<string, unknown>
  const loopback = parseListenerStatus(snapshot.loopback)
  const lan = parseListenerStatus(snapshot.lan)
  if (!loopback || !lan) return
  return { loopback, lan }
}

export function disabledListener(error: string | null = null): ListenerStatus {
  return { enabled: false, hostname: null, port: null, url: null, error }
}

export function lanUrls(port: number, interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()) {
  const urls = new Set<string>()

  for (const entries of Object.values(interfaces)) {
    for (const item of entries ?? []) {
      if (item.family !== "IPv4" || item.internal) continue
      if (item.address.startsWith("169.254.")) continue
      urls.add(`http://${item.address}:${port}`)
    }
  }

  return Array.from(urls)
}
