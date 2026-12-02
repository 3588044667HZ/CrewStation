import { Context, Effect, Schema } from "effect"

export const ListenerStatus = Schema.Struct({
  enabled: Schema.Boolean,
  hostname: Schema.NullOr(Schema.String),
  port: Schema.NullOr(Schema.Number),
  url: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
})

export type ListenerStatus = typeof ListenerStatus.Type

export const Status = Schema.Struct({
  loopback: ListenerStatus,
  lan: ListenerStatus,
})

export type Status = typeof Status.Type

export const StartLanInput = Schema.Struct({
  password: Schema.optional(Schema.String),
  username: Schema.optional(Schema.String),
})

export type StartLanInput = typeof StartLanInput.Type

export class LanStartError extends Schema.TaggedErrorClass<LanStartError>()("LanStartError", {
  message: Schema.String,
}) {}

export interface Interface {
  readonly status: () => Effect.Effect<Status>
  readonly startLan: (input: StartLanInput) => Effect.Effect<ListenerStatus, LanStartError>
  readonly stopLan: () => Effect.Effect<ListenerStatus>
}

export function disabled(error: string | null = null): ListenerStatus {
  return {
    enabled: false,
    hostname: null,
    port: null,
    url: null,
    error,
  }
}

export const Service = Context.Reference<Interface>("@opencode/ListenerControl", {
  defaultValue: () => ({
    status: () => Effect.succeed({ loopback: disabled(), lan: disabled() }),
    startLan: () => Effect.fail(new LanStartError({ message: "Listener control is not available" })),
    stopLan: () => Effect.succeed(disabled()),
  }),
})

export * as ListenerControl from "./listeners"
