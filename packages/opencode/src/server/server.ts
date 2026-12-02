import "./init-projectors"

import { NodeHttpServer } from "@effect/platform-node"
import { AppNodeBuilder } from "@crewstation/core/effect/app-node-builder"
import { Config, ConfigProvider, Context, Effect, Exit, Layer, Option, Redacted, Scope } from "effect"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { OpenApi } from "effect/unstable/httpapi"
import { createServer } from "node:http"
import { randomBytes } from "node:crypto"
import { InstallationBuild, InstallationBuildTime } from "@crewstation/core/installation/version"
import { Identity } from "@crewstation/core/identity"
import { MDNS } from "./mdns"
import { HttpApiApp } from "./routes/instance/httpapi/server"
import { disposeMiddleware } from "./routes/instance/httpapi/lifecycle"
import { WebSocketTracker } from "./routes/instance/httpapi/websocket-tracker"
import { PublicApi } from "./routes/instance/httpapi/public"
import type { CorsOptions } from "@crewstation/server/cors"
import { lazy } from "@/util/lazy"
import { ServerAuth } from "./auth"
import { ListenerAuth } from "./listener-auth"
import { ListenerControl } from "./listeners"

// @ts-ignore This global is needed to prevent ai-sdk from logging warnings to stdout https://github.com/vercel/ai/blob/2dc67e0ef538307f21368db32d5a12345d98831b/packages/ai/src/logger/log-warnings.ts#L85
globalThis.AI_SDK_LOG_WARNINGS = false

export type Listener = {
  hostname: string
  port: number
  url: URL
  stop: (close?: boolean) => Promise<void>
}

export type StartOptions = CorsOptions & {
  readonly token?: string
  readonly lan?: boolean | ListenerControl.StartLanInput
}

export type EmbeddedServer = {
  readonly loopback: Listener & { readonly token: string }
  readonly status: () => Promise<ListenerControl.Status>
  readonly startLan: (input?: ListenerControl.StartLanInput) => Promise<ListenerControl.ListenerStatus>
  readonly stopLan: () => Promise<ListenerControl.ListenerStatus>
  readonly stop: (close?: boolean) => Promise<void>
}

type ServerApp = {
  fetch(request: Request): Response | Promise<Response>
  request(input: string | URL | Request, init?: RequestInit): Response | Promise<Response>
}

type ListenOptions = CorsOptions & {
  port: number
  hostname: string
  mdns?: boolean
  mdnsDomain?: string
}
type ListenerState = {
  scope: Scope.Scope
  server: Context.Service.Shape<typeof HttpServer.HttpServer>
  http: ListenerServer
  websockets: WebSocketTracker.Interface
}
type ListenerAuthSetup = {
  readonly policy: ListenerAuth.Policy
  readonly server: Layer.Layer<ServerAuth.Config, Config.ConfigError>
}

type Profile = "loopback" | "lan"

type ProfileOptions = {
  readonly profile: Profile
  readonly hostname: string
  readonly port: number
  readonly cors?: ReadonlyArray<string>
  readonly auth: ListenerAuthSetup
  readonly control?: ListenerControl.Interface
  readonly token?: string
  readonly credentials?: { readonly username: string; readonly password: string }
  readonly mdns?: { readonly enabled: boolean; readonly domain?: string }
}

type ProfileListener = {
  readonly profile: Profile
  readonly listener: Listener
  readonly stop: (close?: boolean) => Effect.Effect<void>
  readonly token?: string
  readonly credentials?: { readonly username: string; readonly password: string }
}

type Embedded = {
  readonly loopback: ProfileListener
  lan: ProfileListener | undefined
  lanError: string | undefined
  readonly cors?: ReadonlyArray<string>
}

interface ListenerServer {
  readonly closeAll: Effect.Effect<void>
}

class ListenerServerService extends Context.Service<ListenerServerService, ListenerServer>()(
  "@opencode/ListenerServer",
) {}

export const Default = lazy(() => {
  const handler = HttpApiApp.webHandler().handler
  const app: ServerApp = {
    fetch: (request: Request) => handler(request, HttpApiApp.context),
    request(input, init) {
      return app.fetch(input instanceof Request ? input : new Request(new URL(input, "http://localhost"), init))
    },
  }
  return { app }
})

export async function openapi() {
  return OpenApi.fromApi(PublicApi)
}

export let url: URL | undefined

type Runtime = {
  readonly scope: Scope.Scope
  readonly memoMap: Layer.MemoMap
}

let runtimePromise: Promise<Runtime> | undefined
let activeListeners = 0

function ensureRuntime() {
  runtimePromise ??= Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const memoMap = Layer.makeMemoMapUnsafe()
      yield* Layer.buildWithMemoMap(HttpApiApp.runtimeLayer, memoMap, scope)
      return { scope, memoMap }
    }),
  ).catch((error: unknown) => {
    runtimePromise = undefined
    throw error
  })
  return runtimePromise
}

async function beginRuntime() {
  const runtime = await ensureRuntime()
  activeListeners += 1
  return runtime
}

async function endRuntime() {
  activeListeners = Math.max(0, activeListeners - 1)
  if (activeListeners > 0) return
  const pending = runtimePromise
  runtimePromise = undefined
  if (!pending) return
  const runtime = await pending
  await Effect.runPromise(Scope.close(runtime.scope, Exit.void))
}

function configAuth(): ListenerAuthSetup {
  return { policy: { mode: "config" }, server: ServerAuth.Config.layer }
}

function tokenAuth(token: string): ListenerAuthSetup {
  return {
    policy: { mode: "token", token: Redacted.make(token) },
    server: ServerAuth.Config.configLayer({ username: "opencode", password: Option.none() }),
  }
}

function passwordAuth(username: string, password: string): ListenerAuthSetup {
  const config = { username, password: Option.some(password) }
  return {
    policy: { mode: "password", config },
    server: ServerAuth.Config.configLayer(config),
  }
}

function generateToken() {
  return randomBytes(32).toString("base64url")
}

let processToken: string | undefined

function internalToken() {
  processToken ??= Identity.env("SERVER_TOKEN") ?? generateToken()
  return processToken
}

export async function listen(opts: ListenOptions): Promise<Listener> {
  const listener = await Effect.runPromise(legacyListenEffect(opts))
  return listener.listener
}

const legacyListenEffect = Effect.fn("Server.listen")(function* (opts: ListenOptions) {
  const listener = yield* startWithPortFallback(opts, configAuth())
  url = listener.listener.url
  return listener
})

function startWithPortFallback(opts: ListenOptions, auth: ListenerAuthSetup) {
  const input = (port: number): ProfileOptions => ({
    profile: "loopback",
    hostname: opts.hostname,
    port,
    cors: opts.cors,
    auth,
    mdns: { enabled: opts.mdns ?? false, domain: opts.mdnsDomain },
  })
  if (opts.port !== 0) return startProfile(input(opts.port))
  // Match the legacy listener port-resolution behavior: explicit `0` prefers
  // 4096 first, then any free port.
  return startProfile(input(4096)).pipe(Effect.catch(() => startProfile(input(0))))
}

const startProfile = Effect.fn("Server.startProfile")(function* (input: ProfileOptions) {
  const runtime = yield* Effect.promise(() => beginRuntime())
  const scope = Scope.makeUnsafe()
  const memoMap = Layer.forkMemoMapUnsafe(runtime.memoMap)
  const started = yield* Effect.gen(function* () {
    const context = yield* Layer.buildWithMemoMap(listenerLayer(input, input.port), memoMap, scope)
    const state: ListenerState = {
      scope,
      server: Context.get(context, HttpServer.HttpServer),
      http: Context.get(context, ListenerServerService),
      websockets: Context.get(context, WebSocketTracker.Service),
    }
    const address = yield* tcpAddress(state)
    const listenerUrl = makeURL(input.hostname, address.port)
    const unpublishMdns = yield* setupMdns(input.mdns, input.hostname, address.port, scope)
    const stop = yield* makeStop(state, unpublishMdns, listenerUrl)
    yield* Effect.logInfo(`server listening build=${InstallationBuild} buildTime=${InstallationBuildTime}`)
    return { address, listenerUrl, stop }
  }).pipe(
    // `startProfile` can be invoked from a request handler (LAN start over the
    // loopback control API). `Effect.provideContext` merges rather than
    // replaces, so drop the ambient request services explicitly; otherwise the
    // new listener can reuse the current listener's HttpRouter and auth policy.
    Effect.updateContext<never, unknown>(() => HttpApiApp.context),
    Effect.onError(() =>
      Effect.gen(function* () {
        yield* Scope.close(scope, Exit.void).pipe(Effect.ignore)
        yield* Effect.promise(() => endRuntime()).pipe(Effect.ignore)
      }),
    ),
  )
  const release = yield* Effect.cached(Effect.promise(() => endRuntime()).pipe(Effect.ignore))
  const stopEffect = (close?: boolean) => started.stop(close).pipe(Effect.ensuring(release))
  return {
    profile: input.profile,
    listener: {
      hostname: input.hostname,
      port: started.address.port,
      url: started.listenerUrl,
      stop: (close?: boolean) => Effect.runPromiseExit(stopEffect(close)).then(() => undefined),
    },
    stop: stopEffect,
    token: input.token,
    credentials: input.credentials,
  } satisfies ProfileListener
})

function listenerLayer(input: ProfileOptions, port: number) {
  const layer = HttpRouter.serve(
    HttpApiApp.createRoutes({ cors: input.cors }, input.auth.server, { control: !!input.control }),
    {
      middleware: disposeMiddleware,
      disableLogger: true,
      disableListenLog: true,
    },
  ).pipe(
    Layer.provideMerge(AppNodeBuilder.build(WebSocketTracker.node)),
    Layer.provideMerge(serverLayer({ port, hostname: input.hostname })),
    Layer.provide(Layer.succeed(ListenerAuth.Service)(input.auth.policy)),
    // Install a fresh `ConfigProvider` per listener so `Config.string(...)`
    // reads reflect the current `process.env`. Effect's default
    // `ConfigProvider` snapshots `process.env` on first read and caches the
    // result on a module-singleton Reference; without overriding it here,
    // every later `Server.listen()` keeps observing that initial snapshot.
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv())),
  )
  return input.control ? layer.pipe(Layer.provide(Layer.succeed(ListenerControl.Service)(input.control))) : layer
}

function tcpAddress(state: ListenerState) {
  return Effect.gen(function* () {
    if (state.server.address._tag === "TcpAddress") return state.server.address
    yield* Scope.close(state.scope, Exit.void).pipe(Effect.ignore)
    return yield* Effect.die(new Error(`Unexpected HttpServer address tag: ${state.server.address._tag}`))
  })
}

function makeURL(hostname: string, port: number) {
  const result = new URL("http://localhost")
  result.hostname = hostname
  result.port = String(port)
  return result
}

function setupMdns(input: ProfileOptions["mdns"], hostname: string, port: number, scope: Scope.Scope) {
  return Effect.gen(function* () {
    const publish = input?.enabled && port && hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1"
    if (publish) {
      const unpublish = yield* Effect.cached(Effect.sync(() => MDNS.unpublish()))
      yield* Effect.sync(() => MDNS.publish(port, input.domain))
      yield* Scope.addFinalizer(scope, unpublish)
      return unpublish
    }
    if (input?.enabled) {
      yield* Effect.logWarning("mDNS enabled but hostname is loopback; skipping mDNS publish")
    }
    return Effect.void
  })
}

function makeStop(state: ListenerState, unpublishMdns: Effect.Effect<void>, listenerUrl: URL) {
  return Effect.gen(function* () {
    const forceCloseOnce = yield* Effect.cached(forceClose(state).pipe(Effect.ignore))
    const closeScopeOnce = yield* Effect.cached(
      Scope.close(state.scope, Exit.void).pipe(
        Effect.ignore,
        Effect.ensuring(
          Effect.sync(() => {
            if (url === listenerUrl) url = undefined
          }),
        ),
      ),
    )

    return (close?: boolean) =>
      Effect.gen(function* () {
        yield* unpublishMdns
        if (close) yield* forceCloseOnce
        yield* closeScopeOnce
      })
  })
}

function forceClose(state: ListenerState) {
  return Effect.all([state.http.closeAll, state.websockets.closeAll], { concurrency: "unbounded", discard: true })
}

function serverLayer(opts: { port: number; hostname: string }) {
  const server = createServer()
  const serverRef = { closeStarted: false, forceStop: false }
  const close = server.close.bind(server)
  // Keep shutdown owned by NodeHttpServer, but honor listener.stop(true) by
  // force-closing active HTTP sockets when its finalizer calls server.close().
  // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion -- Node's overloads don't preserve a monkey-patched method assignment.
  server.close = ((callback?: Parameters<typeof server.close>[0]) => {
    serverRef.closeStarted = true
    const result = close(callback)
    if (serverRef.forceStop) server.closeAllConnections()
    return result
  }) as typeof server.close

  return Layer.mergeAll(
    NodeHttpServer.layer(() => server, { port: opts.port, host: opts.hostname, gracefulShutdownTimeout: "1 second" }),
    Layer.succeed(ListenerServerService)(
      ListenerServerService.of({
        closeAll: Effect.sync(() => {
          serverRef.forceStop = true
          if (serverRef.closeStarted) server.closeAllConnections()
        }),
      }),
    ),
  )
}

let embedded: Embedded | undefined

function listenerStatus(listener: ProfileListener): ListenerControl.ListenerStatus {
  return {
    enabled: true,
    hostname: listener.listener.hostname,
    port: listener.listener.port,
    url: listener.listener.url.toString(),
    error: null,
  }
}

function statusFor(current: Embedded): ListenerControl.Status {
  return {
    loopback: listenerStatus(current.loopback),
    lan: current.lan ? listenerStatus(current.lan) : ListenerControl.disabled(current.lanError ?? null),
  }
}

function lanFromEnv(): ListenerControl.StartLanInput | undefined {
  const value = Identity.env("SERVER_LAN")
  if (value !== "1" && value?.toLowerCase() !== "true") return undefined
  return {
    password: Identity.env("SERVER_LAN_PASSWORD") ?? Identity.env("SERVER_PASSWORD"),
    username: Identity.env("SERVER_USERNAME"),
  }
}

// The LAN profile binds 0.0.0.0:4096 by default. The port override exists so
// tests and development sidecars can avoid a fixed-port collision with another
// local server; it is not a public CLI/config option.
function lanPort() {
  const value = Number(Identity.env("SERVER_LAN_PORT"))
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 4096
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message || error.name
  if (typeof error === "object" && error !== null) {
    if ("cause" in error) return errorMessage(error.cause)
    if ("message" in error && typeof error.message === "string" && error.message) return error.message
    if ("_tag" in error && typeof error._tag === "string") return error._tag
  }
  return String(error)
}

const startLanFor = Effect.fn("Server.startLan")(function* (current: Embedded, input: ListenerControl.StartLanInput) {
  const username = input.username ?? Identity.env("SERVER_USERNAME") ?? "opencode"
  const password = input.password ?? Identity.env("SERVER_LAN_PASSWORD") ?? Identity.env("SERVER_PASSWORD")
  if (!password) {
    current.lanError = "LAN password is required"
    return yield* new ListenerControl.LanStartError({ message: current.lanError })
  }
  if (current.lan?.credentials?.password === password && current.lan.credentials.username === username) {
    current.lanError = undefined
    return listenerStatus(current.lan)
  }
  if (current.lan) yield* stopLanFor(current)
  const port = lanPort()
  const started = yield* startProfile({
    profile: "lan",
    hostname: "0.0.0.0",
    port,
    cors: current.cors,
    auth: passwordAuth(username, password),
    credentials: { username, password },
  }).pipe(
    Effect.catch((error) => {
      current.lanError = errorMessage(error) || "LAN listener failed"
      return Effect.fail(new ListenerControl.LanStartError({ message: current.lanError }))
    }),
  )
  current.lan = started
  current.lanError = undefined
  return listenerStatus(started)
})

function stopLanFor(current: Embedded) {
  return Effect.gen(function* () {
    const lan = current.lan
    current.lan = undefined
    current.lanError = undefined
    if (lan) yield* lan.stop(true)
    return ListenerControl.disabled()
  })
}

function stopEmbedded(current: Embedded | undefined, close = true) {
  return Effect.gen(function* () {
    if (!current) return
    if (embedded === current) embedded = undefined
    const lan = current.lan
    current.lan = undefined
    if (lan) yield* lan.stop(close)
    yield* current.loopback.stop(close)
  })
}

const control: ListenerControl.Interface = {
  status: () =>
    Effect.sync(() =>
      embedded
        ? statusFor(embedded)
        : {
            loopback: ListenerControl.disabled(),
            lan: ListenerControl.disabled(),
          },
    ),
  startLan: (input) => {
    const current = embedded
    if (!current) {
      return Effect.fail(new ListenerControl.LanStartError({ message: "Embedded server is not running" }))
    }
    return startLanFor(current, input)
  },
  stopLan: () => {
    const current = embedded
    if (!current) return Effect.succeed(ListenerControl.disabled())
    return stopLanFor(current)
  },
}

const startEmbedded = Effect.fn("Server.start")(function* (options: StartOptions) {
  if (embedded) yield* stopEmbedded(embedded, true)
  const token = options.token ?? internalToken()
  const loopback = yield* startProfile({
    profile: "loopback",
    hostname: "127.0.0.1",
    port: 0,
    cors: options.cors,
    auth: tokenAuth(token),
    control,
    token,
  })
  const current: Embedded = { loopback, lan: undefined, lanError: undefined, cors: options.cors }
  embedded = current
  url = loopback.listener.url
  const lan = options.lan === undefined ? lanFromEnv() : options.lan
  if (lan) yield* startLanFor(current, lan === true ? {} : lan).pipe(Effect.ignore)
  return {
    loopback: { ...loopback.listener, token },
    status: () => Effect.runPromise(control.status()),
    startLan: (input?: ListenerControl.StartLanInput) => Effect.runPromise(startLanFor(current, input ?? {})),
    stopLan: () => Effect.runPromise(stopLanFor(current)),
    stop: (close?: boolean) => Effect.runPromise(stopEmbedded(current, close ?? true)),
  } satisfies EmbeddedServer
})

export async function start(options: StartOptions = {}): Promise<EmbeddedServer> {
  return Effect.runPromise(startEmbedded(options))
}

export * as Server from "./server"
