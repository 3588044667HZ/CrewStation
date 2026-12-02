import { Reference } from "@opencode-ai/core/reference"
import { Location } from "@opencode-ai/core/location"
import { LocationServiceMap } from "@opencode-ai/core/location-services"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { InstanceState } from "@/effect/instance-state"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"

export const referenceHandlers = HttpApiBuilder.group(InstanceHttpApi, "reference", (handlers) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service

    const list = Effect.fn("ReferenceHttpApi.list")(function* () {
      const directory = yield* InstanceState.directory
      const layer = locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))
      return yield* Reference.Service.use((reference) => reference.list()).pipe(Effect.provide(layer))
    })

    return handlers.handle("list", list)
  }),
)
