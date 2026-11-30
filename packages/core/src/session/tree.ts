export * as SessionTree from "./tree"

import { Effect } from "effect"
import { SessionV2 } from "../session"
import { SessionSchema } from "./schema"
import { SessionStore } from "./store"

/** Walks parent links to the collaboration root. */
export function rootOf(store: SessionStore.Interface, sessionID: SessionSchema.ID) {
  return Effect.gen(function* () {
    const visited = new Set<SessionSchema.ID>()
    const found = yield* store.get(sessionID)
    if (!found) return yield* Effect.fail(new SessionV2.NotFoundError({ sessionID }))
    let current: SessionSchema.Info = found
    while (current.parentID) {
      if (!visited.add(current.id)) return yield* Effect.die(`Session parent cycle: ${sessionID}`)
      const parent: SessionSchema.Info | undefined = yield* store.get(current.parentID)
      if (!parent) return yield* Effect.fail(new SessionV2.NotFoundError({ sessionID: current.parentID }))
      current = parent
    }
    return current
  })
}
