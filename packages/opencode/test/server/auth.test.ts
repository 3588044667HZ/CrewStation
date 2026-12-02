import { describe, expect, test } from "bun:test"
import { ConfigProvider, Effect, Layer, Option } from "effect"
import { ServerAuth } from "../../src/server/auth"

function read(env: Record<string, unknown>) {
  const config = ServerAuth.Config.layer.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
  )
  return Effect.runPromise(
    Effect.gen(function* () {
      const value = yield* ServerAuth.Config
      return {
        password: Option.getOrUndefined(value.password),
        username: value.username,
      }
    }).pipe(Effect.provide(config)),
  )
}

describe("ServerAuth config", () => {
  test("reads legacy OPENCODE credentials", async () => {
    expect(
      await read({
        OPENCODE_SERVER_PASSWORD: "legacy-password",
        OPENCODE_SERVER_USERNAME: "legacy-user",
      }),
    ).toEqual({ password: "legacy-password", username: "legacy-user" })
  })

  test("reads CREWSTATION credentials", async () => {
    expect(
      await read({
        CREWSTATION_SERVER_PASSWORD: "current-password",
        CREWSTATION_SERVER_USERNAME: "current-user",
      }),
    ).toEqual({ password: "current-password", username: "current-user" })
  })

  test("prefers CREWSTATION credentials when both exist", async () => {
    expect(
      await read({
        CREWSTATION_SERVER_PASSWORD: "current-password",
        OPENCODE_SERVER_PASSWORD: "legacy-password",
        CREWSTATION_SERVER_USERNAME: "current-user",
        OPENCODE_SERVER_USERNAME: "legacy-user",
      }),
    ).toEqual({ password: "current-password", username: "current-user" })
  })

  test("keeps the default basic username", async () => {
    expect(await read({})).toEqual({ password: undefined, username: "opencode" })
  })
})
