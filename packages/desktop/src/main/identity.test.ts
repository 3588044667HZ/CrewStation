import { describe, expect, test } from "bun:test"
import {
  APP_IDS,
  LEGACY_APP_IDS,
  activeDesktopAppId,
  activeLegacyDesktopAppId,
  collectDeepLinks,
  desktopAppId,
  isDeepLinkURL,
  legacyDesktopAppId,
  tauriAppIds,
} from "./identity"

describe("desktop identity", () => {
  test("maps every channel to a CrewStation app id and keeps the legacy id", () => {
    expect(desktopAppId("dev")).toBe("ai.crewstation.desktop.dev")
    expect(desktopAppId("beta")).toBe("ai.crewstation.desktop.beta")
    expect(desktopAppId("prod")).toBe("ai.crewstation.desktop")
    expect(legacyDesktopAppId("dev")).toBe("ai.opencode.desktop.dev")
    expect(legacyDesktopAppId("beta")).toBe("ai.opencode.desktop.beta")
    expect(legacyDesktopAppId("prod")).toBe("ai.opencode.desktop")
    expect(Object.values(APP_IDS)).toEqual([
      "ai.crewstation.desktop.dev",
      "ai.crewstation.desktop.beta",
      "ai.crewstation.desktop",
    ])
    expect(Object.values(LEGACY_APP_IDS)).toEqual([
      "ai.opencode.desktop.dev",
      "ai.opencode.desktop.beta",
      "ai.opencode.desktop",
    ])
  })

  test("uses the dev identity for unpackaged builds", () => {
    expect(activeDesktopAppId("prod", false)).toBe("ai.crewstation.desktop.dev")
    expect(activeLegacyDesktopAppId("prod", false)).toBe("ai.opencode.desktop.dev")
    expect(activeDesktopAppId("beta", true)).toBe("ai.crewstation.desktop.beta")
    expect(activeLegacyDesktopAppId("beta", true)).toBe("ai.opencode.desktop.beta")
  })

  test("checks both Tauri identifiers", () => {
    expect(tauriAppIds("prod", true)).toEqual(["ai.crewstation.desktop", "ai.opencode.desktop"])
    expect(tauriAppIds("dev", false)).toEqual(["ai.crewstation.desktop.dev", "ai.opencode.desktop.dev"])
  })
})

describe("desktop deep link parsing", () => {
  test("accepts CrewStation and legacy OpenCode schemes case-insensitively", () => {
    expect(isDeepLinkURL("crewstation://open-project?directory=/tmp/demo")).toBe(true)
    expect(isDeepLinkURL("opencode://open-project?directory=/tmp/demo")).toBe(true)
    expect(isDeepLinkURL("CrewStation://new-session?directory=/tmp/demo")).toBe(true)
    expect(isDeepLinkURL("OPENCODE://new-session?directory=/tmp/demo")).toBe(true)
  })

  test("rejects unknown schemes and non-URL arguments", () => {
    expect(isDeepLinkURL("https://example.com")).toBe(false)
    expect(isDeepLinkURL("crewstation:open-project")).toBe(false)
    expect(isDeepLinkURL("--flag")).toBe(false)
    expect(isDeepLinkURL("")).toBe(false)
  })

  test("collects only known deep links from argv", () => {
    expect(
      collectDeepLinks([
        "CrewStation.exe",
        "--enable-logging",
        "opencode://open-project?directory=/a",
        "crewstation://new-session?directory=/b",
        "file:///tmp/c",
      ]),
    ).toEqual(["opencode://open-project?directory=/a", "crewstation://new-session?directory=/b"])
  })
})