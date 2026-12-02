import { Config, ConfigProvider, Context, Effect, Layer, Option } from "effect"
import { ConfigService } from "@/effect/config-service"
import { Identity } from "@crewstation/core/identity"

const bool = (name: string) => Identity.config.boolean(name).pipe(Config.withDefault(false))
const positiveInteger = (name: string) =>
  Identity.config.number(name).pipe(
    Config.map((value) => (Number.isInteger(value) && value > 0 ? value : undefined)),
    Config.orElse(() => Config.succeed(undefined)),
  )
const experimental = bool("EXPERIMENTAL")
const enabledByExperimental = (name: string) =>
  Config.all({ experimental, enabled: Identity.config.boolean(name).pipe(Config.option) }).pipe(
    Config.map((flags) => Option.getOrElse(flags.enabled, () => flags.experimental)),
  )

export class Service extends ConfigService.Service<Service>()("@opencode/RuntimeFlags", {
  autoShare: bool("AUTO_SHARE"),
  pure: bool("PURE"),
  disableDefaultPlugins: bool("DISABLE_DEFAULT_PLUGINS"),
  disableEmbeddedWebUi: bool("DISABLE_EMBEDDED_WEB_UI"),
  disableExternalSkills: bool("DISABLE_EXTERNAL_SKILLS"),
  disableLspDownload: bool("DISABLE_LSP_DOWNLOAD"),
  disableClaudeCodePrompt: Config.all({
    broad: bool("DISABLE_CLAUDE_CODE"),
    direct: bool("DISABLE_CLAUDE_CODE_PROMPT"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  disableClaudeCodeSkills: Config.all({
    broad: bool("DISABLE_CLAUDE_CODE"),
    direct: bool("DISABLE_CLAUDE_CODE_SKILLS"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  enableExa: Config.all({
    experimental,
    enabled: bool("ENABLE_EXA"),
    legacy: bool("EXPERIMENTAL_EXA"),
  }).pipe(Config.map((flags) => flags.experimental || flags.enabled || flags.legacy)),
  enableParallel: Config.all({
    enabled: bool("ENABLE_PARALLEL"),
    legacy: bool("EXPERIMENTAL_PARALLEL"),
  }).pipe(Config.map((flags) => flags.enabled || flags.legacy)),
  enableExperimentalModels: bool("ENABLE_EXPERIMENTAL_MODELS"),
  enableQuestionTool: bool("ENABLE_QUESTION_TOOL"),
  experimentalReferences: enabledByExperimental("EXPERIMENTAL_REFERENCES"),
  experimentalBackgroundSubagents: enabledByExperimental("EXPERIMENTAL_BACKGROUND_SUBAGENTS"),
  experimentalAgentTeams: enabledByExperimental("EXPERIMENTAL_AGENT_TEAMS"),
  experimentalLspTy: bool("EXPERIMENTAL_LSP_TY"),
  experimentalLspTool: enabledByExperimental("EXPERIMENTAL_LSP_TOOL"),
  experimentalOxfmt: enabledByExperimental("EXPERIMENTAL_OXFMT"),
  experimentalPlanMode: enabledByExperimental("EXPERIMENTAL_PLAN_MODE"),
  experimentalCodeMode: enabledByExperimental("EXPERIMENTAL_CODE_MODE"),
  experimentalEventSystem: enabledByExperimental("EXPERIMENTAL_EVENT_SYSTEM"),
  experimentalWorkspaces: enabledByExperimental("EXPERIMENTAL_WORKSPACES"),
  experimentalIconDiscovery: enabledByExperimental("EXPERIMENTAL_ICON_DISCOVERY"),
  outputTokenMax: positiveInteger("EXPERIMENTAL_OUTPUT_TOKEN_MAX"),
  bashDefaultTimeoutMs: positiveInteger("EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS"),
  teamWatchdogIntervalMs: positiveInteger("EXPERIMENTAL_TEAM_WATCHDOG_INTERVAL_MS").pipe(
    Config.map((value) => value ?? 60_000),
  ),
  teamWatchdogPermissionMs: positiveInteger("EXPERIMENTAL_TEAM_WATCHDOG_PERMISSION_MS").pipe(
    Config.map((value) => value ?? 300_000),
  ),
  teamWatchdogInactiveMs: positiveInteger("EXPERIMENTAL_TEAM_WATCHDOG_INACTIVE_MS").pipe(
    Config.map((value) => value ?? 600_000),
  ),
  experimentalNativeLlm: bool("EXPERIMENTAL_NATIVE_LLM"),
  experimentalWebSockets: bool("EXPERIMENTAL_WEBSOCKETS"),
  client: Identity.config.string("CLIENT").pipe(Config.withDefault("cli")),
}) {}

export type Info = Context.Service.Shape<typeof Service>

const emptyConfigLayer = Service.layer.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  Layer.orDie,
)

export const layer = (overrides: Partial<Info> = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const flags = yield* Service
      return Service.of({ ...flags, ...overrides })
    }),
  ).pipe(Layer.provide(emptyConfigLayer))

export const node = LayerNode.make({ service: Service, layer: Service.layer.pipe(Layer.orDie), deps: [] })

export * as RuntimeFlags from "./runtime-flags"
import { LayerNode } from "@crewstation/core/effect/layer-node"
