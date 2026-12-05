import { Config } from "effect"
import { Identity } from "../identity"

export function truthy(key: string) {
  return Identity.truthy(key)
}

const copy = Identity.env("EXPERIMENTAL_DISABLE_COPY_ON_SELECT")
const fff = Identity.env("DISABLE_FFF")

function enabledByExperimental(key: string) {
  return Identity.enabledByExperimental(key)
}

export const Flag = {
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env["OTEL_EXPORTER_OTLP_ENDPOINT"],
  OTEL_EXPORTER_OTLP_HEADERS: process.env["OTEL_EXPORTER_OTLP_HEADERS"],

  OPENCODE_AUTO_HEAP_SNAPSHOT: truthy("AUTO_HEAP_SNAPSHOT"),
  OPENCODE_GIT_BASH_PATH: Identity.env("GIT_BASH_PATH"),
  OPENCODE_CONFIG: Identity.env("CONFIG"),
  OPENCODE_CONFIG_CONTENT: Identity.env("CONFIG_CONTENT"),
  OPENCODE_DISABLE_AUTOUPDATE: truthy("DISABLE_AUTOUPDATE"),
  OPENCODE_ALWAYS_NOTIFY_UPDATE: truthy("ALWAYS_NOTIFY_UPDATE"),
  OPENCODE_DISABLE_PRUNE: truthy("DISABLE_PRUNE"),
  OPENCODE_DISABLE_TERMINAL_TITLE: truthy("DISABLE_TERMINAL_TITLE"),
  OPENCODE_SHOW_TTFD: truthy("SHOW_TTFD"),
  OPENCODE_DISABLE_AUTOCOMPACT: truthy("DISABLE_AUTOCOMPACT"),
  OPENCODE_DISABLE_MODELS_FETCH: truthy("DISABLE_MODELS_FETCH"),
  OPENCODE_DISABLE_MOUSE: truthy("DISABLE_MOUSE"),
  OPENCODE_FAKE_VCS: Identity.env("FAKE_VCS"),
  OPENCODE_SERVER_PASSWORD: Identity.env("SERVER_PASSWORD"),
  OPENCODE_SERVER_USERNAME: Identity.env("SERVER_USERNAME"),
  OPENCODE_DISABLE_FFF: fff === undefined ? process.platform === "win32" : truthy("DISABLE_FFF"),

  // Experimental
  OPENCODE_EXPERIMENTAL_FILEWATCHER: Identity.config.boolean("EXPERIMENTAL_FILEWATCHER").pipe(
    Config.withDefault(false),
  ),
  OPENCODE_EXPERIMENTAL_DISABLE_FILEWATCHER: Identity.config.boolean("EXPERIMENTAL_DISABLE_FILEWATCHER").pipe(
    Config.withDefault(false),
  ),
  OPENCODE_EXPERIMENTAL_DISABLE_COPY_ON_SELECT:
    copy === undefined ? process.platform === "win32" : truthy("EXPERIMENTAL_DISABLE_COPY_ON_SELECT"),
  OPENCODE_MODELS_URL: Identity.env("MODELS_URL"),
  OPENCODE_MODELS_PATH: Identity.env("MODELS_PATH"),
  MODELS_SNAPSHOT_URL: process.env["MODELS_SNAPSHOT_URL"],
  MODELS_SNAPSHOT_PATH: process.env["MODELS_SNAPSHOT_PATH"],
  OPENCODE_DB: Identity.env("DB"),

  OPENCODE_WORKSPACE_ID: Identity.env("WORKSPACE_ID"),
  OPENCODE_EXPERIMENTAL_WORKSPACES: enabledByExperimental("EXPERIMENTAL_WORKSPACES"),

  // Evaluated at access time (not module load) because tests, the CLI, and
  // external tooling set these env vars at runtime.
  get OPENCODE_DISABLE_PROJECT_CONFIG() {
    return truthy("DISABLE_PROJECT_CONFIG")
  },
  get OPENCODE_V2_MCP() {
    return truthy("V2_MCP")
  },
  get OPENCODE_EXPERIMENTAL_REFERENCES() {
    return enabledByExperimental("EXPERIMENTAL_REFERENCES")
  },
  get OPENCODE_TUI_CONFIG() {
    return Identity.env("TUI_CONFIG")
  },
  get OPENCODE_CONFIG_DIR() {
    return Identity.env("CONFIG_DIR")
  },
  get OPENCODE_PURE() {
    return truthy("PURE")
  },
  get OPENCODE_PERMISSION() {
    return Identity.env("PERMISSION")
  },
  get OPENCODE_PERMISSION_TIMEOUT() {
    return Identity.env("PERMISSION_TIMEOUT")
  },
  get OPENCODE_PLUGIN_META_FILE() {
    return Identity.env("PLUGIN_META_FILE")
  },
  get OPENCODE_CLIENT() {
    return Identity.env("CLIENT") ?? "cli"
  },
}
