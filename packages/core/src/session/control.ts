export * as SessionControl from "./control"

import { Context, Effect, Layer } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { SessionSchema } from "./schema"
import { SessionRunner } from "./runner"
import { SessionRunnerLLM } from "./runner/llm"
import { SessionRunCoordinator } from "./run-coordinator"

/** Location-local execution controls for tools that only act inside their session tree. */
export interface Interface {
  readonly active: Effect.Effect<ReadonlySet<SessionSchema.ID>>
  readonly wake: (sessionID: SessionSchema.ID) => Effect.Effect<void>
  readonly interrupt: (sessionID: SessionSchema.ID) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/v2/SessionControl") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const runner = yield* SessionRunner.Service
    const coordinator = yield* SessionRunCoordinator.make<SessionSchema.ID, SessionRunner.RunError>({
      drain: (sessionID, force) => runner.run({ sessionID, force }),
    })
    return Service.of({
      active: coordinator.active,
      wake: coordinator.wake,
      interrupt: coordinator.interrupt,
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [SessionRunnerLLM.node],
})
