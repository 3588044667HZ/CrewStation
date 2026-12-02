export type Channel = "dev" | "beta" | "prod"

export const APP_NAMES = {
  dev: "CrewStation Dev",
  beta: "CrewStation Beta",
  prod: "CrewStation",
} as const

export const APP_IDS = {
  dev: "ai.crewstation.desktop.dev",
  beta: "ai.crewstation.desktop.beta",
  prod: "ai.crewstation.desktop",
} as const

// Legacy identifiers stay readable for user-data migration and protocol
// compatibility. Do not use these for new files or new installs.
export const LEGACY_APP_IDS = {
  dev: "ai.opencode.desktop.dev",
  beta: "ai.opencode.desktop.beta",
  prod: "ai.opencode.desktop",
} as const

export const PROTOCOL_SCHEMES = ["crewstation", "opencode"] as const
export const LEGACY_PROTOCOL_SCHEMES = ["opencode"] as const

const DEEP_LINK_SCHEMES = new Set<string>(PROTOCOL_SCHEMES)

export function desktopAppId(channel: Channel) {
  return APP_IDS[channel]
}

export function legacyDesktopAppId(channel: Channel) {
  return LEGACY_APP_IDS[channel]
}

// Packaged builds follow the channel; unpackaged builds always share the dev
// identity so local development never touches the prod app directory.
export function activeDesktopAppId(channel: Channel, packaged: boolean) {
  return packaged ? APP_IDS[channel] : APP_IDS.dev
}

export function activeLegacyDesktopAppId(channel: Channel, packaged: boolean) {
  return packaged ? LEGACY_APP_IDS[channel] : LEGACY_APP_IDS.dev
}

// Tauri installs predate the Electron app ids. Check the current and legacy
// identifiers because a pre-release CrewStation build may have used either.
export function tauriAppIds(channel: Channel, packaged: boolean) {
  return [activeDesktopAppId(channel, packaged), activeLegacyDesktopAppId(channel, packaged)]
}

export function isDeepLinkURL(value: string) {
  const match = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value)
  return Boolean(match && DEEP_LINK_SCHEMES.has(match[1].toLowerCase()))
}

export function collectDeepLinks(args: readonly string[]) {
  return args.filter(isDeepLinkURL)
}
