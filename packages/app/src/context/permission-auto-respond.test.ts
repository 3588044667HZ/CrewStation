import { describe, expect, test } from "bun:test"
import type { PermissionRequest, Session } from "@opencode-ai/sdk/v2/client"
import { base64Encode } from "@crewstation/core/util/encode"
import {
  applyGlobalAutoAccept,
  autoRespondsPermission,
  fromAutoApproveConfig,
  GLOBAL_ACCEPT_KEY,
  isDirectoryAutoAccepting,
  isGlobalAutoAccepting,
  sessionAutoAccept,
  toAutoApproveConfig,
} from "./permission-auto-respond"

const session = (input: { id: string; parentID?: string }) =>
  ({
    id: input.id,
    parentID: input.parentID,
  }) as Session

const permission = (sessionID: string) =>
  ({
    sessionID,
  }) as Pick<PermissionRequest, "sessionID">

describe("autoRespondsPermission", () => {
  test("uses a parent session's directory-scoped auto-accept", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/root`]: true,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), directory)).toBe(true)
  })

  test("uses a parent session's legacy auto-accept key", () => {
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]

    expect(autoRespondsPermission({ root: true }, sessions, permission("child"), "/tmp/project")).toBe(true)
  })

  test("defaults to requiring approval when no lineage override exists", () => {
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" }), session({ id: "other" })]
    const autoAccept = {
      other: true,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), "/tmp/project")).toBe(false)
  })

  test("inherits a parent session's false override", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/root`]: false,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), directory)).toBe(false)
  })

  test("prefers a child override over parent override", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/root`]: false,
      [`${base64Encode(directory)}/child`]: true,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), directory)).toBe(true)
  })

  test("falls back to directory-level auto-accept", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/*`]: true,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("root"), directory)).toBe(true)
    expect(sessionAutoAccept(autoAccept, sessions, permission("root"), directory)).toBeUndefined()
  })

  test("session-level override takes precedence over directory-level", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/*`]: true,
      [`${base64Encode(directory)}/root`]: false,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("root"), directory)).toBe(false)
  })

  test("parent false override takes precedence over directory-level auto-accept", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/*`]: true,
      [`${base64Encode(directory)}/root`]: false,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), directory)).toBe(false)
  })

  test("parent true override takes precedence over disabled directory fallback", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const autoAccept = {
      [`${base64Encode(directory)}/*`]: false,
      [`${base64Encode(directory)}/root`]: true,
    }

    expect(autoRespondsPermission(autoAccept, sessions, permission("child"), directory)).toBe(true)
  })
})

describe("global auto-accept", () => {
  test("takes precedence over session and directory overrides", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" })]
    const autoAccept = {
      [GLOBAL_ACCEPT_KEY]: true,
      [`${base64Encode(directory)}/root`]: false,
      [`${base64Encode(directory)}/*`]: false,
    }

    expect(isGlobalAutoAccepting(autoAccept)).toBe(true)
    expect(autoRespondsPermission(autoAccept, sessions, permission("root"), directory)).toBe(true)
    expect(isDirectoryAutoAccepting(autoAccept, directory)).toBe(true)
  })

  test("applies without a known session or directory", () => {
    expect(autoRespondsPermission({ [GLOBAL_ACCEPT_KEY]: true }, [], permission("ses_unknown"))).toBe(true)
    expect(isGlobalAutoAccepting({ [GLOBAL_ACCEPT_KEY]: true })).toBe(true)
    expect(isGlobalAutoAccepting({ [GLOBAL_ACCEPT_KEY]: false })).toBe(false)
    expect(isGlobalAutoAccepting({})).toBe(false)
  })

  test("disabling global clears session and directory keys", () => {
    const directory = "/tmp/project"
    const sessions = [session({ id: "root" }), session({ id: "child", parentID: "root" })]
    const enabled = applyGlobalAutoAccept(
      {
        root: true,
        [`${base64Encode(directory)}/*`]: true,
        other: true,
      },
      true,
    )

    expect(autoRespondsPermission(enabled, sessions, permission("child"), directory)).toBe(true)
    const disabled = applyGlobalAutoAccept(enabled, false)
    expect(disabled).toEqual({})
    expect(autoRespondsPermission(disabled, sessions, permission("child"), directory)).toBe(false)
  })
})

describe("toAutoApproveConfig", () => {
  test("separates global, directory, and session scopes", () => {
    const directory = "/tmp/project"
    const value = toAutoApproveConfig({
      [GLOBAL_ACCEPT_KEY]: true,
      [`${base64Encode(directory)}/*`]: true,
      [`${base64Encode(directory)}/ses_1`]: false,
      ses_2: true,
    })

    expect(value).toEqual({
      global: true,
      directories: { [directory]: true },
      sessions: { ses_1: false, ses_2: true },
    })
  })

  test("preserves false overrides", () => {
    const directory = "/tmp/project"
    expect(
      toAutoApproveConfig({
        [GLOBAL_ACCEPT_KEY]: true,
        [`${base64Encode(directory)}/*`]: false,
        ses_1: false,
      }),
    ).toEqual({
      global: true,
      directories: { [directory]: false },
      sessions: { ses_1: false },
    })
  })

  test("ignores undefined entries", () => {
    expect(toAutoApproveConfig({ ses_1: undefined, ses_2: true })).toEqual({
      global: false,
      directories: {},
      sessions: { ses_2: true },
    })
  })

  test("round-trips the persisted policy", () => {
    const directory = "/tmp/project"
    const value = {
      global: true,
      directories: { [directory]: false },
      sessions: { ses_1: true, ses_2: false },
    }
    expect(toAutoApproveConfig(fromAutoApproveConfig(value))).toEqual(value)
  })

  test("hydrates legacy boolean policy", () => {
    expect(fromAutoApproveConfig(true)).toEqual({ [GLOBAL_ACCEPT_KEY]: true })
    expect(fromAutoApproveConfig(false)).toEqual({})
    expect(fromAutoApproveConfig(undefined)).toEqual({})
  })
})

describe("isDirectoryAutoAccepting", () => {
  test("returns true when directory key is set", () => {
    const directory = "/tmp/project"
    const autoAccept = { [`${base64Encode(directory)}/*`]: true }
    expect(isDirectoryAutoAccepting(autoAccept, directory)).toBe(true)
  })

  test("returns false when directory key is not set", () => {
    expect(isDirectoryAutoAccepting({}, "/tmp/project")).toBe(false)
  })

  test("returns false when directory key is explicitly false", () => {
    const directory = "/tmp/project"
    const autoAccept = { [`${base64Encode(directory)}/*`]: false }
    expect(isDirectoryAutoAccepting(autoAccept, directory)).toBe(false)
  })
})
