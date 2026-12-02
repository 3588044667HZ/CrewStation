import { ListenerControl } from "@/server/listeners"

import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InvalidRequestError } from "../errors"
import { ListenersApi } from "../groups/listeners"

export const listenersHandlers = HttpApiBuilder.group(ListenersApi, "listeners", (handlers) =>
  Effect.gen(function* () {
    const control = yield* ListenerControl.Service

    const status = Effect.fn("ListenersHttpApi.status")(function* () {
      return yield* control.status()
    })

    const startLan = Effect.fn("ListenersHttpApi.startLan")(function* (ctx: {
      payload: ListenerControl.StartLanInput
    }) {
      return yield* control
        .startLan(ctx.payload)
        .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message })))
    })

    const stopLan = Effect.fn("ListenersHttpApi.stopLan")(function* () {
      return yield* control.stopLan()
    })

    return handlers.handle("status", status).handle("startLan", startLan).handle("stopLan", stopLan)
  }),
)
