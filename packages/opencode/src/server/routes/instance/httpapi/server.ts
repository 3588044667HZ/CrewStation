import { Config as EffectConfig, Context, Effect, Layer } from "effect"
import { HttpApiBuilder, OpenApi } from "effect/unstable/httpapi"
import { HttpClient, HttpMiddleware, HttpRouter, HttpServer, HttpServerResponse } from "effect/unstable/http"
import * as Socket from "effect/unstable/socket/Socket"
import { FSUtil } from "@crewstation/core/fs-util"
import * as Observability from "@crewstation/core/observability"
import { Account } from "@/account/account"
import { Agent } from "@/agent/agent"
import { Auth } from "@/auth"
import { BackgroundJob } from "@/background/job"
import { Command } from "@/command"
import { Config } from "@/config/config"
import { Workspace } from "@/control-plane/workspace"
import { Env } from "@/env"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Format } from "@/format"
import { Git } from "@/git"
import { Installation } from "@/installation"
import { LSP } from "@/lsp/lsp"
import { MCP } from "@/mcp"
import { McpAuth } from "@/mcp/auth"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { InstanceStore } from "@/project/instance-store"
import { Project } from "@/project/project"
import { Pack } from "@/pack"
import { Vcs } from "@/project/vcs"
import { ProviderAuth } from "@/provider/auth"
import { Provider } from "@/provider/provider"
import { Question } from "@/question"
import { Semantic } from "@/semantic/manager"
import { SessionCompaction } from "@/session/compaction"
import { Instruction } from "@/session/instruction"
import { LLM } from "@/session/llm"
import { SessionProcessor } from "@/session/processor"
import { SessionPrompt } from "@/session/prompt"
import { SessionRevert } from "@/session/revert"
import { SessionRunState } from "@/session/run-state"
import { Session } from "@/session/session"
import { SessionStatus } from "@/session/status"
import { SessionSummary } from "@/session/summary"
import { Todo } from "@/session/todo"
import { Blackboard } from "@/session/blackboard"
import { Mailbox } from "@/session/mailbox"
import { TeamTask } from "@/session/team-task"
import { SessionShare } from "@/share/session"
import { ShareNext } from "@/share/share-next"
import { Skill } from "@/skill"
import { Discovery } from "@/skill/discovery"
import { Snapshot } from "@/snapshot"
import { Storage } from "@/storage/storage"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { Worktree } from "@/worktree"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MoveSession } from "@crewstation/core/control-plane/move-session"
import { Backup } from "@crewstation/core/backup/backup"
import { BackupScheduler } from "@crewstation/core/backup/scheduler"
import { Database } from "@crewstation/core/database/database"
import { AppNodeBuilderV1 } from "@/effect/app-node-builder-v1"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { httpClient } from "@crewstation/core/effect/app-node-platform"
import { EventV2 } from "@crewstation/core/event"
import { ModelsDev } from "@crewstation/core/models-dev"
import { Npm } from "@crewstation/core/npm"
import { ProjectV2 } from "@crewstation/core/project"
import { ProjectDirectories } from "@crewstation/core/project/directories"
import { ProjectCopy } from "@crewstation/core/project/copy"
import { PtyTicket } from "@crewstation/core/pty/ticket"
import { LocationServiceMap, locationServiceMapLayer } from "@crewstation/core/location-services"
import { Ripgrep } from "@crewstation/core/ripgrep"
import { SessionProjector } from "@crewstation/core/session/projector"
import { lazy } from "@/util/lazy"
import { CorsConfig, isAllowedCorsOrigin, type CorsOptions } from "@crewstation/server/cors"
import { serveUIEffect } from "@/server/shared/ui"
import { ServerAuth } from "@/server/auth"
import { InstanceHttpApi, RootHttpApi } from "./api"
import { PublicApi } from "./public"
import {
  authorizationLayer,
  authorizationRouterMiddleware,
  ptyConnectAuthorizationLayer,
} from "./middleware/authorization"
import { EventApi } from "./groups/event"
import { ListenersApi } from "./groups/listeners"
import { PtyConnectApi } from "./groups/pty"
import { eventHandlers } from "./handlers/event"
import { backupHandlers } from "./handlers/backup"
import { configHandlers } from "./handlers/config"
import { controlHandlers } from "./handlers/control"
import { controlPlaneHandlers } from "./handlers/control-plane"
import { experimentalHandlers } from "./handlers/experimental"
import { fileHandlers } from "./handlers/file"
import { globalHandlers } from "./handlers/global"
import { instanceHandlers } from "./handlers/instance"
import { listenersHandlers } from "./handlers/listeners"
import { mcpHandlers } from "./handlers/mcp"
import { permissionHandlers } from "./handlers/permission"
import { projectHandlers } from "./handlers/project"
import { projectCopyHandlers } from "./handlers/project-copy"
import { providerHandlers } from "./handlers/provider"
import { referenceHandlers } from "./handlers/reference"
import { ptyConnectHandlers, ptyHandlers } from "./handlers/pty"
import { questionHandlers } from "./handlers/question"
import { semanticHandlers } from "./handlers/semantic"
import { sessionHandlers } from "./handlers/session"
import { syncHandlers } from "./handlers/sync"
import { tuiHandlers } from "./handlers/tui"
import { workspaceHandlers } from "./handlers/workspace"
import { instanceContextLayer } from "./middleware/instance-context"
import { workspaceRoutingLayer } from "./middleware/workspace-routing"
import { disposeMiddleware } from "./lifecycle"
import { memoMap } from "@crewstation/core/effect/memo-map"
import { compressionLayer } from "./middleware/compression"
import { corsVaryFix } from "./middleware/cors-vary"
import { errorLayer } from "./middleware/error"
import { fenceLayer } from "./middleware/fence"
import { schemaErrorLayer } from "./middleware/schema-error"

export const context = Context.makeUnsafe<unknown>(new Map())

const cors = (corsOptions?: CorsOptions) =>
  HttpRouter.middleware(
    HttpMiddleware.cors({
      allowedOrigins: (origin) => isAllowedCorsOrigin(origin, corsOptions),
      maxAge: 86_400,
    }),
    { global: true },
  )

// Route tree:
// - rootApiRoutes: typed /global/* and control routes; auth is declared by RootHttpApi.
// - eventApiRoutes: typed SSE route with instance routing context and its existing API contract.
// - ptyConnectApiRoutes: typed WebSocket upgrade route with ticket-aware auth.
// - instanceApiRoutes: remaining typed instance routes.
// - uiRoute: raw catch-all fallback; auth is router middleware so public static assets can bypass it.
function createRouteTree(options?: { readonly control?: boolean }) {
  const workspaceRoutingLive = workspaceRoutingLayer.pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal))
  const rootApiRoutes = HttpApiBuilder.layer(RootHttpApi).pipe(
    Layer.provide([backupHandlers, controlHandlers, controlPlaneHandlers, globalHandlers]),
    Layer.provide(schemaErrorLayer),
  )
  const eventApiRoutes = HttpApiBuilder.layer(EventApi).pipe(
    Layer.provide(eventHandlers),
    Layer.provide([workspaceRoutingLive, instanceContextLayer]),
  )
  const ptyConnectApiRoutes = HttpApiBuilder.layer(PtyConnectApi).pipe(
    Layer.provide(ptyConnectHandlers),
    Layer.provide([workspaceRoutingLive, instanceContextLayer]),
  )
  const instanceApiRoutes = HttpApiBuilder.layer(InstanceHttpApi).pipe(
    Layer.provide([
      configHandlers,
      experimentalHandlers,
      fileHandlers,
      instanceHandlers,
      mcpHandlers,
      projectHandlers,
      projectCopyHandlers,
      ptyHandlers,
      questionHandlers,
      permissionHandlers,
      providerHandlers,
      referenceHandlers,
      semanticHandlers,
      sessionHandlers,
      syncHandlers,
      tuiHandlers,
      workspaceHandlers,
    ]),
  )

  const instanceRoutes = instanceApiRoutes.pipe(
    Layer.provide([workspaceRoutingLive, instanceContextLayer, schemaErrorLayer]),
  )

  const listenersApiRoutes = options?.control
    ? HttpApiBuilder.layer(ListenersApi).pipe(Layer.provide(listenersHandlers), Layer.provide(schemaErrorLayer))
    : undefined

  // `OpenApi.fromApi` is non-trivial; defer until /doc is actually hit so
  // processes that never serve it (CLI, scripts) don't pay at module load.
  // `HttpServerResponse.jsonUnsafe` runs JSON.stringify eagerly, so caching
  // the response also caches the serialized body — every /doc request reuses
  // the same Uint8Array instead of re-stringifying the spec.
  const docResponse = lazy(() => HttpServerResponse.jsonUnsafe(OpenApi.fromApi(PublicApi)))

  const docRoute = HttpRouter.use((router) => router.add("GET", "/doc", () => Effect.succeed(docResponse())))

  const uiRoute = HttpRouter.use((router) =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const client = yield* HttpClient.HttpClient
      const flags = yield* RuntimeFlags.Service
      yield* router.add("*", "/*", (request) =>
        serveUIEffect(request, { fs, client, disableEmbeddedWebUi: flags.disableEmbeddedWebUi }),
      )
    }),
  )

  if (listenersApiRoutes) {
    return Layer.mergeAll(
      rootApiRoutes,
      eventApiRoutes,
      ptyConnectApiRoutes,
      instanceRoutes,
      docRoute,
      uiRoute,
      listenersApiRoutes,
    )
  }
  return Layer.mergeAll(rootApiRoutes, eventApiRoutes, ptyConnectApiRoutes, instanceRoutes, docRoute, uiRoute)
}

const app = LayerNode.group([
  Npm.node,
  FSUtil.node,
  Database.node,
  Backup.node,
  BackupScheduler.node,
  Auth.node,
  Account.node,
  Config.node,
  Env.node,
  Git.node,
  Ripgrep.node,
  Storage.node,
  Snapshot.node,
  Plugin.node,
  ModelsDev.node,
  Provider.node,
  ProviderAuth.node,
  Agent.node,
  Skill.node,
  Discovery.node,
  Question.node,
  Permission.node,
  Todo.node,
  Blackboard.node,
  Mailbox.node,
  TeamTask.node,
  Session.node,
  SessionProjector.node,
  SessionStatus.node,
  BackgroundJob.node,
  RuntimeFlags.node,
  EventV2Bridge.node,
  SessionRunState.node,
  SessionProcessor.node,
  SessionCompaction.node,
  SessionRevert.node,
  SessionSummary.node,
  SessionPrompt.node,
  Instruction.node,
  LLM.node,
  LSP.node,
  MCP.node,
  McpAuth.node,
  Command.node,
  Truncate.node,
  ToolRegistry.node,
  Pack.node,
  Semantic.node,
  Format.node,
  Project.node,
  Vcs.node,
  Workspace.node,
  Worktree.node,
  Installation.node,
  ShareNext.node,
  SessionShare.node,
  InstanceStore.node,
  httpClient,
  EventV2.node,
  ProjectV2.node,
  ProjectDirectories.node,
  ProjectCopy.node,
  PtyTicket.node,
])

// One service graph is built per process and shared by every listener. The
// layer objects are module constants so a shared `Layer.MemoMap` can reuse the
// same database, session, event, tool, and location instances for loopback and
// LAN instead of constructing a second server runtime.
export const runtimeLayer = Layer.mergeAll(
  AppNodeBuilderV1.build(app),
  AppNodeBuilderV1.build(MoveSession.node, [[LocationServiceMap.node, locationServiceMapLayer]]),
  locationServiceMapLayer,
).pipe(
  // Must stay last: layers provided later in this pipe build beneath earlier ones,
  // so Observability must come after every service graph. Otherwise eagerly forked
  // fibers (e.g. the ModelsDev background refresh) capture Effect's default stdout
  // logger and corrupt the TUI (#34730).
  Layer.provideMerge(Observability.layer),
)

export type Runtime = Layer.Success<typeof runtimeLayer>

export function createRoutes(
  corsOptions?: CorsOptions,
  auth: Layer.Layer<ServerAuth.Config, EffectConfig.ConfigError> = ServerAuth.Config.layer,
  options?: { readonly control?: boolean },
) {
  return createRouteTree(options).pipe(
    Layer.provide([authorizationLayer, ptyConnectAuthorizationLayer, authorizationRouterMiddleware.layer]),
    Layer.provide([
      auth,
      errorLayer,
      compressionLayer,
      corsVaryFix,
      fenceLayer,
      cors(corsOptions),
      HttpServer.layerServices,
    ]),
    Layer.provide(Layer.succeed(CorsConfig)(corsOptions)),
    Layer.provide(runtimeLayer),
  )
}

export const routes = createRoutes()

export const webHandler = lazy(() =>
  HttpRouter.toWebHandler(routes, {
    disableLogger: true,
    memoMap,
    middleware: disposeMiddleware,
  }),
)

export * as HttpApiApp from "./server"
