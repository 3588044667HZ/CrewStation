import { Context, Redacted } from "effect"
import type { ServerAuth } from "./auth"

export type Policy =
  | { readonly mode: "config" }
  | { readonly mode: "token"; readonly token: Redacted.Redacted }
  | { readonly mode: "password"; readonly config: ServerAuth.Info }

export const Service = Context.Reference<Policy>("@opencode/ListenerAuth", {
  defaultValue: () => ({ mode: "config" }),
})

export * as ListenerAuth from "./listener-auth"
