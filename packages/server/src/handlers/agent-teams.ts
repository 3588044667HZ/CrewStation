import { Blackboard } from "@opencode-ai/core/session/blackboard"
import { Mailbox } from "@opencode-ai/core/session/mailbox"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Api } from "../api"
import { SessionNotFoundError } from "@opencode-ai/protocol/errors"

export const AgentTeamsHandler = HttpApiBuilder.group(Api, "server.agent-teams", (handlers) =>
  Effect.gen(function* () {
    const blackboard = yield* Blackboard.Service
    const mailbox = yield* Mailbox.Service

    return handlers
      .handle(
        "session.blackboard",
        Effect.fn(function* (ctx) {
          return {
            data: yield* blackboard.list({ sessionID: ctx.params.sessionID, prefix: ctx.query.prefix }).pipe(
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(
                  new SessionNotFoundError({
                    sessionID: error.sessionID,
                    message: `Session not found: ${error.sessionID}`,
                  }),
                ),
              ),
            ),
          }
        }),
      )
      .handle(
        "session.inbox",
        Effect.fn(function* (ctx) {
          return {
            data: yield* mailbox.list({
              sessionID: ctx.params.sessionID,
              unreadOnly: ctx.query.unread,
              limit: ctx.query.limit,
            }),
          }
        }),
      )
  }),
)
