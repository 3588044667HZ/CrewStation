import { ButtonV2 } from "@crewstation/ui/v2/button-v2"
import { Switch } from "@crewstation/ui/v2/switch-v2"
import { TextInputV2 } from "@crewstation/ui/v2/text-input-v2"
import { createEffect, createSignal, Show, type Component } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@opencode-ai/sdk/v2/client"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { showToast } from "@/utils/toast"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./settings-v2.css"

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

const defaults: Boost = {
  enabled: false,
  output_tokens: 32_000,
  output_headroom_tokens: 0,
  context_multiplier: 1,
  context_max_chars: 160_000,
  tool_output_multiplier: 1,
  compaction_reserve_tokens: 20_000,
  preserve_recent_tokens: 15_000,
}

type NumberKey = {
  [K in keyof Boost]-?: Boost[K] extends number | undefined ? K : never
}[keyof Boost]

export const SettingsBoostV2: Component = () => {
  const language = useLanguage()
  const serverSync = useServerSync()
  const [state, setState] = createStore<Boost>({ ...defaults })
  const [saving, setSaving] = createSignal(false)
  let seeded = false

  const config = () => serverSync().data.config as Config & BoostConfig
  const current = () => config().experimental?.boost

  createEffect(() => {
    const value = current()
    if (seeded || !value) return
    setState({ ...defaults, ...value })
    seeded = true
  })

  const setNumber = (key: NumberKey, value: string) => {
    const next = value.trim() === "" ? undefined : Number(value)
    setState(key, next !== undefined && Number.isFinite(next) ? next : undefined)
  }

  const number = (key: NumberKey) => {
    const value = state[key]
    return value === undefined ? "" : String(value)
  }

  const applyPreset = (preset: "safe" | "boost" | "max") => {
    if (preset === "safe") {
      setState({ ...defaults })
      return
    }
    if (preset === "boost") {
      setState({
        ...defaults,
        enabled: true,
        output_tokens: 64_000,
        output_headroom_tokens: 8_000,
        context_multiplier: 1.5,
        context_max_chars: 240_000,
        tool_output_multiplier: 2,
        compaction_reserve_tokens: 32_000,
      })
      return
    }
    setState({
      ...defaults,
      enabled: true,
      output_tokens: 128_000,
      output_headroom_tokens: 16_000,
      context_multiplier: 2,
      context_max_chars: 320_000,
      tool_output_multiplier: 4,
      compaction_reserve_tokens: 48_000,
      preserve_recent_tokens: 30_000,
    })
  }

  const save = () => {
    setSaving(true)
    const experimental = { ...(config().experimental ?? {}), boost: { ...state } }
    void serverSync()
      .updateConfig({ ...config(), experimental } as Config)
      .then(() => {
        showToast({ variant: "success", title: language.t("settings.boost.saved") })
      })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: language.t("settings.boost.saveFailed"),
          description: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => setSaving(false))
  }

  const output = () => (state.output_tokens ?? 0) + (state.output_headroom_tokens ?? 0)

  return (
    <>
      <div class="settings-v2-tab-header">
        <div class="settings-v2-tab-header-row">
          <h2 class="settings-v2-tab-title">{language.t("settings.boost.title")}</h2>
          <ButtonV2 size="normal" variant="contrast" disabled={saving()} onClick={save}>
            {saving() ? language.t("common.saving") : language.t("common.save")}
          </ButtonV2>
        </div>
        <p class="settings-v2-tab-description">{language.t("settings.boost.description")}</p>
      </div>

      <div class="settings-v2-tab-body">
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.boost.presets.title")}</h3>
          <div class="settings-v2-boost-presets">
            <ButtonV2 size="small" variant="outline" onClick={() => applyPreset("safe")}>
              {language.t("settings.boost.preset.safe")}
            </ButtonV2>
            <ButtonV2 size="small" variant="outline" onClick={() => applyPreset("boost")}>
              {language.t("settings.boost.preset.boost")}
            </ButtonV2>
            <ButtonV2 size="small" variant="outline" onClick={() => applyPreset("max")}>
              {language.t("settings.boost.preset.max")}
            </ButtonV2>
          </div>
          <p class="settings-v2-boost-note">{language.t("settings.boost.warning")}</p>
        </div>

        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.boost.enabled.title")}
            description={language.t("settings.boost.enabled.description")}
          >
            <Switch checked={state.enabled ?? false} onChange={(value) => setState("enabled", value)} />
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.output.title")}
            description={language.t("settings.boost.output.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="1"
                value={number("output_tokens")}
                aria-label={language.t("settings.boost.output.title")}
                onInput={(event) => setNumber("output_tokens", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.headroom.title")}
            description={language.t("settings.boost.headroom.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="0"
                value={number("output_headroom_tokens")}
                aria-label={language.t("settings.boost.headroom.title")}
                onInput={(event) => setNumber("output_headroom_tokens", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.output.total")}
            description={language.t("settings.boost.output.totalDescription")}
          >
            <span class="settings-v2-backup-value settings-v2-backup-value--numeric">{output()}</span>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.context.title")}
            description={language.t("settings.boost.context.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="1"
                max="8"
                step="0.1"
                value={number("context_multiplier")}
                aria-label={language.t("settings.boost.context.title")}
                onInput={(event) => setNumber("context_multiplier", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.contextMax.title")}
            description={language.t("settings.boost.contextMax.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="12000"
                value={number("context_max_chars")}
                aria-label={language.t("settings.boost.contextMax.title")}
                onInput={(event) => setNumber("context_max_chars", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.tool.title")}
            description={language.t("settings.boost.tool.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="1"
                max="8"
                step="0.1"
                value={number("tool_output_multiplier")}
                aria-label={language.t("settings.boost.tool.title")}
                onInput={(event) => setNumber("tool_output_multiplier", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.compactionReserve.title")}
            description={language.t("settings.boost.compactionReserve.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="0"
                value={number("compaction_reserve_tokens")}
                aria-label={language.t("settings.boost.compactionReserve.title")}
                onInput={(event) => setNumber("compaction_reserve_tokens", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <SettingsRowV2
            title={language.t("settings.boost.preserve.title")}
            description={language.t("settings.boost.preserve.description")}
          >
            <div class="settings-v2-backup-input">
              <TextInputV2
                type="number"
                min="0"
                value={number("preserve_recent_tokens")}
                aria-label={language.t("settings.boost.preserve.title")}
                onInput={(event) => setNumber("preserve_recent_tokens", event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>
        </SettingsListV2>

        <Show when={state.enabled}>
          <p class="settings-v2-boost-note">{language.t("settings.boost.effective", { output: output() })}</p>
        </Show>
      </div>
    </>
  )
}
