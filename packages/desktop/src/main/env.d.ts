interface ImportMetaEnv {
  readonly OPENCODE_CHANNEL: string
  readonly OPENCODE_BUILD_ID: string
  readonly OPENCODE_DESKTOP_SIDECAR: "v1" | "v2"
  readonly OPENCODE_DESKTOP_APP_KEY: string | undefined
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module "virtual:opencode-server" {
  export namespace Server {
    export const start: typeof import("../../../opencode/dist/types/src/node").Server.start
  }
  export namespace Config {
    export const get: typeof import("../../../opencode/dist/types/src/node").Config.get
    export type Info = import("../../../opencode/dist/types/src/node").Config.Info
  }
  export const bootstrap: typeof import("../../../opencode/dist/types/src/node").bootstrap
}
