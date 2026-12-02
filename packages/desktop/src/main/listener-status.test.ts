import { describe, expect, test } from "bun:test"
import { lanUrls, parseListenerSnapshot, parseListenerStatus } from "./listener-status"

describe("listener status", () => {
  test("parses a listener snapshot", () => {
    expect(
      parseListenerSnapshot({
        loopback: {
          enabled: true,
          hostname: "127.0.0.1",
          port: 12345,
          url: "http://127.0.0.1:12345",
          error: null,
        },
        lan: {
          enabled: false,
          hostname: null,
          port: null,
          url: null,
          error: null,
        },
      }),
    ).toEqual({
      loopback: {
        enabled: true,
        hostname: "127.0.0.1",
        port: 12345,
        url: "http://127.0.0.1:12345",
        error: null,
      },
      lan: {
        enabled: false,
        hostname: null,
        port: null,
        url: null,
        error: null,
      },
    })
  })

  test("rejects malformed listener status", () => {
    expect(parseListenerStatus({ enabled: true, port: "4096" })).toBeUndefined()
    expect(parseListenerSnapshot({ loopback: { enabled: true } })).toBeUndefined()
  })

  test("lists only external IPv4 LAN URLs", () => {
    expect(
      lanUrls(4096, {
        ethernet: [
          {
            address: "192.168.1.20",
            netmask: "255.255.255.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: false,
            cidr: "192.168.1.20/24",
          },
          {
            address: "169.254.10.20",
            netmask: "255.255.0.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: false,
            cidr: "169.254.10.20/16",
          },
          {
            address: "127.0.0.1",
            netmask: "255.0.0.0",
            family: "IPv4",
            mac: "00:00:00:00:00:00",
            internal: true,
            cidr: "127.0.0.1/8",
          },
        ],
      }),
    ).toEqual(["http://192.168.1.20:4096"])
  })
})
