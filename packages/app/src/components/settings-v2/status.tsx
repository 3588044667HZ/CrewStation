import { Tag } from "@crewstation/ui/v2/badge-v2"
import { ButtonV2 } from "@crewstation/ui/v2/button-v2"
import type { Config, LspStatus, SemanticStatusInfo } from "@opencode-ai/sdk/v2/client"
import {
  createMemo,
  createResource,
  createSignal,
  For,
  onCleanup,
  Show,
  type Component,
  type JSXElement,
} from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useGlobal } from "@/context/global"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { formatBuildTime } from "@/utils/server-health"
import { showToast } from "@/utils/toast"
import { DebugBar } from "@/components/debug-bar"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./settings-v2.css"

type Tab = "overview" | "providers" | "services" | "storage" | "diagnostics"

type Boost = {
  enabled?: boolean
  output_tokens?: number
  output_headroom_tokens?: number
  context_multiplier?: number
  context_max_chars?: number
  tool_output_multiplier?: number
  compaction_reserve_tokens?: number
  preserve_recent_tokens?: number
}

type BoostConfig = {
  experimental?: {
    boost?: Boost
  }
}

type McpStatus = {
  status: string
  error?: string
}

type ServiceSnapshot = {
  mcp: Record<string, McpStatus>
  lsp: LspStatus[]
  semantic?: SemanticStatusInfo
  errors: string[]
}

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "overview", label: "settings.status.tab.overview" },
  { id: "providers", label: "settings.status.tab.providers" },
  { id: "services", label: "settings.status.tab.services" },
  { id: "storage", label: "settings.status.tab.storage" },
  { id: "diagnostics", label: "settings.status.tab.diagnostics" },
]

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const baseURL = (input?: string) => {
  if (!input) return
  try {
    const url = new URL(input)
    url.username = ""
    url.password = ""
    return url.toString().replace(/\/$/, "")
  } catch {
    return input.replace(/\/\/[^@/]+@/, "//")
  }
}

const isLoopback = (input?: string) => {
  if (!input) return false
  try {
    const host = new URL(input).hostname
    return host === "localhost" || host === "127.0.0.1" || host === "::1"
  } catch {
    return false
  }
}

const pluginID = (item: string | [string, ...unknown[]]) => (typeof item === "string" ? item : item[0])

export const SettingsStatusV2: Component<{ directory?: string }> = (props) => {
  const language = useLanguage()
  const platform = usePlatform()
  const global = useGlobal()
  const server = useServer()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const [tab, setTab] = createSignal<Tab>("overview")
  const [eventState, setEventState] = createSignal({ count: 0, last: undefined as number | undefined })

  const config = () => serverSync().data.config
  const provider = () => serverSync().data.provider
  const path = () => serverSync().data.path
  const health = () => global.servers.health[server.key]
  const boost = () => (config() as Config & BoostConfig).experimental?.boost
  const clientBuild = import.meta.env.OPENCODE_BUILD_ID ?? "local"
  const serverBuild = () => health()?.build
  const authType = () => {
    const conn = server.current
    if (!conn) return "none"
    if (conn.http.auth?.type) return conn.http.auth.type
    if (conn.type === "http" && conn.authToken) return "token"
    return "none"
  }
  const serverURL = () => baseURL(server.current?.http.url)

  const buildMatch = createMemo(() => {
    const current = serverBuild()
    if (!current || current === "local" || clientBuild === "local") return
    return current === clientBuild
  })

  const providerItems = createMemo(() =>
    Array.from(provider().all.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((item) => ({
        id: item.id,
        name: item.name,
        source: item.source,
        models: Object.keys(item.models).length,
        connected: provider().connected.includes(item.id),
      })),
  )

  const modelCount = createMemo(() =>
    providerItems().reduce((total, item) => total + item.models, 0),
  )

  const plugins = createMemo(() =>
    (config().plugin ?? []).map((item) => pluginID(item as string | [string, ...unknown[]])),
  )

  const [services, { refetch }] = createResource(
    () => props.directory,
    async (directory): Promise<ServiceSnapshot | undefined> => {
      if (!directory) return
      const client = serverSDK().createClient({ directory, throwOnError: true })
      const errors: string[] = []
      const report = (label: string, error: unknown) => {
        errors.push(`${label}: ${errorMessage(error)}`)
      }
      const mcp = await client.mcp
        .status()
        .then((result) => (result.data ?? {}) as Record<string, McpStatus>)
        .catch((error) => {
          report("MCP", error)
          return {}
        })
      const lsp = await client.lsp
        .status()
        .then((result) => result.data ?? [])
        .catch((error) => {
          report("LSP", error)
          return []
        })
      const semantic = await client.semantic
        .status()
        .then((result) => result.data)
        .catch((error) => {
          report("Semantic", error)
          return undefined
        })
      return { mcp, lsp, semantic, errors }
    },
  )

  const warnings = createMemo(() => {
    const items: string[] = []
    if (buildMatch() === false) items.push(language.t("settings.status.storage.buildMismatch"))
    if (!props.directory) items.push(language.t("settings.status.storage.noProject"))
    if (server.current?.type === "http") {
      const url = server.current.http.url
      if (url.startsWith("http://") && !isLoopback(url)) {
        items.push(language.t("settings.status.storage.remoteHttp"))
      }
    }
    return items
  })

  const snapshot = () => ({
    generatedAt: new Date().toISOString(),
    build: {
      gui: clientBuild,
      guiTime: import.meta.env.OPENCODE_BUILD_TIME,
      server: serverBuild(),
      serverTime: health()?.buildTime,
      match: buildMatch(),
    },
    server: {
      url: serverURL(),
      auth: authType(),
      healthy: health()?.healthy,
      version: health()?.version,
      device: health()?.device,
    },
    config: {
      model: config().model,
      smallModel: config().small_model,
      boost: boost(),
    },
    providers: providerItems(),
    services: services()
      ? {
          mcp: services()?.mcp,
          lsp: services()?.lsp,
          semantic: services()?.semantic,
          plugins: plugins(),
          errors: services()?.errors,
        }
      : undefined,
    warnings: warnings(),
  })

  const copy = () => {
    if (!navigator.clipboard) {
      showToast({ variant: "error", title: language.t("common.requestFailed") })
      return
    }
    void navigator.clipboard
      .writeText(JSON.stringify(snapshot(), null, 2))
      .then(() => showToast({ variant: "success", title: language.t("settings.status.copied") }))
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: errorMessage(error),
        }),
      )
  }

  const refresh = () => {
    void refetch()
    serverSync().refreshProviders()
  }

  const openPath = (value?: string) => {
    if (!value || !platform.revealPath) return
    void platform.revealPath(value)
  }

  const exportLogs = () => {
    const exportDebugLogs = platform.exportDebugLogs
    if (!exportDebugLogs) return
    void exportDebugLogs().then(
      () => showToast({ variant: "success", title: language.t("settings.status.exported") }),
      (error: unknown) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: errorMessage(error),
        }),
    )
  }

  onCleanup(serverSDK().event.listen(() => setEventState((current) => ({ count: current.count + 1, last: Date.now() }))))

  const value = (content: JSXElement, tone?: "good" | "bad" | "muted") => (
    <span
      class="settings-v2-status-value"
      data-tone={tone}
    >
      {content}
    </span>
  )

  const pathRow = (title: string, current: string | undefined) => (
    <SettingsRowV2 title={title} description={current || language.t("settings.status.unknown")}>
      <Show when={current && platform.revealPath}>
        <ButtonV2 size="small" variant="outline" onClick={() => openPath(current)}>
          {language.t("settings.status.open")}
        </ButtonV2>
      </Show>
    </SettingsRowV2>
  )

  return (
    <>
      <div class="settings-v2-tab-header">
        <div class="settings-v2-tab-header-row">
          <h2 class="settings-v2-tab-title">{language.t("settings.status.title")}</h2>
          <div class="settings-v2-status-actions">
            <ButtonV2 size="small" variant="outline" icon="reset" onClick={refresh}>
              {language.t("settings.status.refresh")}
            </ButtonV2>
            <ButtonV2 size="small" variant="outline" icon="outline-copy" onClick={copy}>
              {language.t("settings.status.copy")}
            </ButtonV2>
          </div>
        </div>
        <p class="settings-v2-tab-description">{language.t("settings.status.description")}</p>
      </div>

      <div class="settings-v2-tab-body">
        <div class="settings-v2-status-tabs" role="tablist" aria-label={language.t("settings.status.title")}>
          <For each={tabs}>
            {(item) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab() === item.id}
                data-active={tab() === item.id ? "" : undefined}
                class="settings-v2-status-tab"
                onClick={() => setTab(item.id)}
              >
                {language.t(item.label)}
              </button>
            )}
          </For>
        </div>

        <Show when={tab() === "overview"}>
          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.build.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.build.gui")}
                description={formatBuildTime(import.meta.env.OPENCODE_BUILD_TIME) ?? clientBuild}
              >
                {value(clientBuild)}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.build.server")}
                description={formatBuildTime(health()?.buildTime) ?? language.t("settings.status.unknown")}
              >
                {value(serverBuild() ?? language.t("settings.status.unknown"))}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.build.match")}
                description={
                  buildMatch() === false
                    ? language.t("settings.status.build.mismatch")
                    : language.t("settings.status.build.note")
                }
              >
                <Show
                  when={buildMatch() !== undefined}
                  fallback={value(language.t("settings.status.unknown"), "muted")}
                >
                  <Tag variant={buildMatch() ? "accent" : "neutral"}>
                    {buildMatch() ? language.t("settings.status.yes") : language.t("settings.status.no")}
                  </Tag>
                </Show>
              </SettingsRowV2>
            </SettingsListV2>
          </div>

          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.server.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.server.url")}
                description={serverURL() ?? language.t("settings.status.unknown")}
              >
                {value(server.name || language.t("settings.status.unknown"), "muted")}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.server.auth")}
                description={language.t("settings.status.server.authNote")}
              >
                {value(authType(), "muted")}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.server.health")}
                description={health()?.device?.name ?? language.t("settings.status.server.healthNote")}
              >
                <Tag variant={health()?.healthy ? "accent" : "neutral"}>
                  {health()?.healthy === true
                    ? language.t("settings.status.server.healthy")
                    : health()?.healthy === false
                      ? language.t("settings.status.server.unhealthy")
                      : language.t("settings.status.unknown")}
                </Tag>
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.platform")}
                description={`${platform.platform}${platform.os ? ` · ${platform.os}` : ""}`}
              >
                {value(health()?.version ?? platform.version ?? language.t("settings.status.unknown"), "muted")}
              </SettingsRowV2>
            </SettingsListV2>
          </div>

          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.defaults.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.defaultModel")}
                description={language.t("settings.status.defaultModelNote")}
              >
                {value(config().model ?? provider().defaultModel?.modelID ?? language.t("settings.status.unknown"))}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.smallModel")}
                description={language.t("settings.status.smallModelNote")}
              >
                {value(config().small_model ?? language.t("settings.status.unknown"), "muted")}
              </SettingsRowV2>
            </SettingsListV2>
          </div>
        </Show>

        <Show when={tab() === "providers"}>
          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.providers.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.providers.count")}
                description={language.t("settings.status.providers.countNote")}
              >
                {value(providerItems().length)}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.providers.models")}
                description={language.t("settings.status.providers.modelsNote")}
              >
                {value(modelCount())}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.providers.connected")}
                description={language.t("settings.status.providers.connectedNote")}
              >
                {value(provider().connected.length)}
              </SettingsRowV2>
            </SettingsListV2>
          </div>

          <div class="settings-v2-section">
            <SettingsListV2>
              <Show
                when={providerItems().length > 0}
                fallback={
                  <div class="settings-v2-status-empty">{language.t("settings.status.providers.empty")}</div>
                }
              >
                <For each={providerItems()}>
                  {(item) => (
                    <div class="settings-v2-status-item">
                      <div class="settings-v2-status-item-copy">
                        <span class="settings-v2-status-item-title">{item.name}</span>
                        <span class="settings-v2-status-item-meta">
                          {item.id} · {item.source}
                        </span>
                      </div>
                      <div class="settings-v2-status-item-end">
                        <span class="settings-v2-status-item-count">{item.models}</span>
                        <Show when={item.connected}>
                          <Tag variant="accent">{language.t("settings.status.providers.connectedTag")}</Tag>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </SettingsListV2>
          </div>
        </Show>

        <Show when={tab() === "services"}>
          <Show
            when={props.directory}
            fallback={
              <div class="settings-v2-status-empty">{language.t("settings.status.services.noDirectory")}</div>
            }
          >
            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.status.services.mcp")}</h3>
              <SettingsListV2>
                <Show
                  when={Object.keys(services()?.mcp ?? {}).length > 0}
                  fallback={<div class="settings-v2-status-empty">{language.t("settings.status.none")}</div>}
                >
                  <For each={Object.entries(services()?.mcp ?? {}).sort(([a], [b]) => a.localeCompare(b))}>
                    {([name, item]) => (
                      <SettingsRowV2
                        title={name}
                        description={item.error ?? language.t("settings.status.services.mcpNote")}
                      >
                        <Tag variant={item.status === "connected" ? "accent" : "neutral"}>{item.status}</Tag>
                      </SettingsRowV2>
                    )}
                  </For>
                </Show>
              </SettingsListV2>
            </div>

            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.status.services.lsp")}</h3>
              <SettingsListV2>
                <Show
                  when={(services()?.lsp ?? []).length > 0}
                  fallback={<div class="settings-v2-status-empty">{language.t("settings.status.none")}</div>}
                >
                  <For each={services()?.lsp ?? []}>
                    {(item) => (
                      <SettingsRowV2 title={item.name || item.id} description={item.root}>
                        <Tag variant={item.status === "connected" ? "accent" : "neutral"}>{item.status}</Tag>
                      </SettingsRowV2>
                    )}
                  </For>
                </Show>
              </SettingsListV2>
            </div>

            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.status.services.semantic")}</h3>
              <SettingsListV2>
                <SettingsRowV2
                  title={language.t("settings.status.services.semanticState")}
                  description={
                    services()?.semantic?.current ??
                    services()?.semantic?.phase ??
                    language.t("settings.status.services.semanticNote")
                  }
                >
                  <Show
                    when={services()?.semantic}
                    fallback={value(language.t("settings.status.none"), "muted")}
                  >
                    <Tag variant={services()?.semantic?.status === "ready" ? "accent" : "neutral"}>
                      {services()?.semantic?.status}
                    </Tag>
                  </Show>
                </SettingsRowV2>
                <SettingsRowV2
                  title={language.t("settings.status.services.progress")}
                  description={services()?.semantic?.phase ?? language.t("settings.status.services.semanticNote")}
                >
                  {value(
                    `${Math.round(Number(services()?.semantic?.progress ?? 0) * 100)}%`,
                    services()?.semantic?.status === "failed" ? "bad" : "muted",
                  )}
                </SettingsRowV2>
              </SettingsListV2>
            </div>

            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.status.services.plugins")}</h3>
              <SettingsListV2>
                <Show
                  when={plugins().length > 0}
                  fallback={<div class="settings-v2-status-empty">{language.t("settings.status.none")}</div>}
                >
                  <For each={plugins()}>
                    {(plugin) => (
                      <div class="settings-v2-status-item">
                        <span class="settings-v2-status-item-title">{plugin}</span>
                      </div>
                    )}
                  </For>
                </Show>
              </SettingsListV2>
            </div>

            <Show when={(services()?.errors ?? []).length > 0}>
              <div class="settings-v2-section">
                <h3 class="settings-v2-section-title">{language.t("settings.status.errors")}</h3>
                <SettingsListV2>
                  <For each={services()?.errors ?? []}>
                    {(error) => (
                      <div class="settings-v2-status-item">
                        <span class="settings-v2-status-error">{error}</span>
                      </div>
                    )}
                  </For>
                </SettingsListV2>
              </div>
            </Show>
          </Show>
        </Show>

        <Show when={tab() === "storage"}>
          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.paths.title")}</h3>
            <SettingsListV2>
              {pathRow(language.t("settings.status.path.config"), path().config)}
              {pathRow(language.t("settings.status.path.state"), path().state)}
              {pathRow(language.t("settings.status.path.home"), path().home)}
              {pathRow(language.t("settings.status.path.directory"), path().directory)}
              {pathRow(language.t("settings.status.path.worktree"), path().worktree)}
              <SettingsRowV2
                title={language.t("settings.status.path.database")}
                description={path().state || language.t("settings.status.unknown")}
              >
                {value(language.t("settings.status.path.databaseNote"), "muted")}
              </SettingsRowV2>
            </SettingsListV2>
          </div>

          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.boost.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.boost.enabled")}
                description={language.t("settings.status.boost.note")}
              >
                <Tag variant={boost()?.enabled ? "accent" : "neutral"}>
                  {boost()?.enabled
                    ? language.t("settings.status.boost.enabled")
                    : language.t("settings.status.boost.disabled")}
                </Tag>
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.boost.output")}
                description={language.t("settings.status.boost.outputNote")}
              >
                {value(
                  `${(boost()?.output_tokens ?? 0) + (boost()?.output_headroom_tokens ?? 0)}`,
                  "muted",
                )}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.boost.context")}
                description={language.t("settings.status.boost.contextNote")}
              >
                {value(`${boost()?.context_multiplier ?? 1}x`, "muted")}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.boost.tool")}
                description={language.t("settings.status.boost.toolNote")}
              >
                {value(`${boost()?.tool_output_multiplier ?? 1}x`, "muted")}
              </SettingsRowV2>
            </SettingsListV2>
          </div>

          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.warnings")}</h3>
            <SettingsListV2>
              <Show
                when={warnings().length > 0}
                fallback={<div class="settings-v2-status-empty">{language.t("settings.status.noWarnings")}</div>}
              >
                <For each={warnings()}>
                  {(warning) => (
                    <div class="settings-v2-status-item">
                      <span class="settings-v2-status-warning">{warning}</span>
                    </div>
                  )}
                </For>
              </Show>
            </SettingsListV2>
          </div>
        </Show>

        <Show when={tab() === "diagnostics"}>
          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.diagnostics.title")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.status.diagnostics.events")}
                description={language.t("settings.status.diagnostics.eventsNote")}
              >
                {value(
                  eventState().last
                    ? `${eventState().count} · ${new Date(eventState().last!).toLocaleTimeString()}`
                    : language.t("settings.status.none"),
                  "muted",
                )}
              </SettingsRowV2>
              <SettingsRowV2
                title={language.t("settings.status.diagnostics.errors")}
                description={language.t("settings.status.diagnostics.errorsNote")}
              >
                {value(
                  services()?.errors.length || serverSync().error
                    ? language.t("settings.status.diagnostics.hasErrors")
                    : language.t("settings.status.none"),
                  services()?.errors.length || serverSync().error ? "bad" : "muted",
                )}
              </SettingsRowV2>
              <Show when={platform.exportDebugLogs}>
                <SettingsRowV2
                  title={language.t("settings.status.diagnostics.logs")}
                  description={language.t("settings.status.diagnostics.logsNote")}
                >
                  <ButtonV2 size="small" variant="outline" onClick={exportLogs}>
                    {language.t("settings.status.exportLogs")}
                  </ButtonV2>
                </SettingsRowV2>
              </Show>
            </SettingsListV2>
          </div>

          <Show when={(services()?.errors.length ?? 0) > 0}>
            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.status.errors")}</h3>
              <SettingsListV2>
                <For each={services()?.errors ?? []}>
                  {(error) => (
                    <div class="settings-v2-status-item">
                      <span class="settings-v2-status-error">{error}</span>
                    </div>
                  )}
                </For>
              </SettingsListV2>
            </div>
          </Show>

          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.status.diagnostics.performance")}</h3>
            <div class="settings-v2-status-debug">
              <DebugBar inline />
            </div>
          </div>
        </Show>
      </div>
    </>
  )
}
