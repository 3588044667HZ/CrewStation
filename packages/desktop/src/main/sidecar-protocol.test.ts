import { describe, expect, test } from "bun:test"
import { parseSidecarCommand, parseSidecarMessage } from "./sidecar-protocol"

const disabled = { enabled: false, hostname: null, port: null, url: null, error: null }
const loopback = { enabled: true, hostname: "127.0.0.1", port: 54321, url: "http://127.0.0.1:54321", error: null }
const lan = { enabled: false, hostname: null, port: null, url: null, error: "port busy" }

describe("sidecar protocol", () => {
  test("parses a start command with token and LAN config", () => {
    expect(
      parseSidecarCommand({
        type: "start",
        token: "loopback-token",
        lan: { password: "lan-password", username: "opencode" },
        userDataPath: "C:\\state",
      }),
    ).toEqual({
      type: "start",
      token: "loopback-token",
      lan: { password: "lan-password", username: "opencode" },
      userDataPath: "C:\\state",
    })
  })

  test("parses a disabled LAN start command", () => {
    expect(
      parseSidecarCommand({
        type: "start",
        token: "loopback-token",
        lan: false,
        userDataPath: "/state",
      }),
    ).toEqual({ type: "start", token: "loopback-token", lan: false, userDataPath: "/state" })
  })

  test("rejects start commands without a loopback token", () => {
    expect(
      parseSidecarCommand({
        type: "start",
        lan: false,
        userDataPath: "/state",
      }),
    ).toBeUndefined()
    expect(
      parseSidecarCommand({
        type: "start",
        token: "",
        lan: false,
        userDataPath: "/state",
      }),
    ).toBeUndefined()
  })

  test("rejects malformed LAN config", () => {
    expect(
      parseSidecarCommand({
        type: "start",
        token: "loopback-token",
        lan: { password: 1 },
        userDataPath: "/state",
      }),
    ).toBeUndefined()
  })

  test("parses stop commands", () => {
    expect(parseSidecarCommand({ type: "stop" })).toEqual({ type: "stop" })
  })

  test("parses a ready message with URL, token, and listener status", () => {
    expect(
      parseSidecarMessage({
        type: "ready",
        url: "http://127.0.0.1:54321",
        token: "loopback-token",
        status: { loopback, lan },
      }),
    ).toEqual({
      type: "ready",
      url: "http://127.0.0.1:54321",
      token: "loopback-token",
      status: { loopback, lan },
    })
  })

  test("rejects a ready message without listener status", () => {
    expect(
      parseSidecarMessage({
        type: "ready",
        url: "http://127.0.0.1:54321",
        token: "loopback-token",
      }),
    ).toBeUndefined()
  })

  test("parses error messages", () => {
    expect(parseSidecarMessage({ type: "error", error: { message: "boom" } })).toEqual({
      type: "error",
      error: { message: "boom" },
    })
  })

  test("ignores unknown messages", () => {
    expect(parseSidecarMessage({ type: "unknown" })).toBeUndefined()
    expect(parseSidecarMessage({ type: "ready", url: "http://127.0.0.1:1", token: "t", status: { loopback, lan: disabled } })).toEqual({
      type: "ready",
      url: "http://127.0.0.1:1",
      token: "t",
      status: { loopback, lan: disabled },
    })
  })
})
