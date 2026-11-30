import { Session } from "@opencode-ai/schema/session"
import { PositiveInt } from "@opencode-ai/schema/schema"
import { Context, Schema, SchemaGetter } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, OpenApi } from "effect/unstable/httpapi"
import { SessionNotFoundError } from "../errors"

const QueryBoolean = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(Schema.Boolean, {
    decode: SchemaGetter.transform((value) => value === "true"),
    encode: SchemaGetter.transform((value) => (value ? "true" : "false")),
  }),
)

export const BlackboardEntry = Schema.Struct({
  rootSessionID: Session.ID,
  key: Schema.String,
  value: Schema.String,
  authorSessionID: Session.ID.pipe(Schema.optional),
  authorAgent: Schema.String.pipe(Schema.optional),
  version: Schema.Number,
  timeCreated: Schema.Number,
  timeUpdated: Schema.Number,
}).annotate({ identifier: "SessionBlackboardEntry" })

export const PeerInboxMessage = Schema.Struct({
  id: Schema.String,
  rootSessionID: Session.ID,
  fromSessionID: Session.ID,
  fromAgent: Schema.String.pipe(Schema.optional),
  toSessionID: Session.ID,
  kind: Schema.String,
  body: Schema.String,
  hop: Schema.Number,
  replyTo: Schema.String.pipe(Schema.optional),
  status: Schema.String,
  timeCreated: Schema.Number,
}).annotate({ identifier: "SessionPeerInboxMessage" })

export const BlackboardQuery = Schema.Struct({
  prefix: Schema.String.pipe(Schema.optional),
}).annotate({ identifier: "SessionBlackboardQuery" })

export const InboxQuery = Schema.Struct({
  unread: QueryBoolean.pipe(Schema.optional),
  limit: Schema.NumberFromString.pipe(Schema.decodeTo(PositiveInt), Schema.optional),
}).annotate({ identifier: "SessionInboxQuery" })

export const makeAgentTeamsGroup = <I extends HttpApiMiddleware.AnyId, S>(
  sessionLocationMiddleware: Context.Key<I, S>,
) =>
  HttpApiGroup.make("server.agent-teams")
    .add(
      HttpApiEndpoint.get("session.blackboard", "/api/session/:sessionID/blackboard", {
        params: { sessionID: Session.ID },
        query: BlackboardQuery,
        success: Schema.Struct({ data: Schema.Array(BlackboardEntry) }),
        error: SessionNotFoundError,
      })
        .middleware(sessionLocationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.session.blackboard",
            summary: "Get session blackboard",
            description:
              "List shared blackboard key-value entries for the session tree rooted at the top-level ancestor session.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.get("session.inbox", "/api/session/:sessionID/inbox", {
        params: { sessionID: Session.ID },
        query: InboxQuery,
        success: Schema.Struct({ data: Schema.Array(PeerInboxMessage) }),
        error: SessionNotFoundError,
      })
        .middleware(sessionLocationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "v2.session.inbox",
            summary: "Get session peer inbox",
            description: "List peer messages delivered to the session.",
          }),
        ),
    )
    .annotateMerge(
      OpenApi.annotations({
        title: "agent teams",
        description: "Experimental Agent Teams blackboard and peer inbox routes.",
      }),
    )
