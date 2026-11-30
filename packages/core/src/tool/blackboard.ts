export * as BlackboardTool from "./blackboard"

import { ToolFailure } from "@opencode-ai/llm"
import { Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { PermissionV2 } from "../permission"
import { optional } from "../schema"
import { Blackboard } from "../session/blackboard"
import { SessionSchema } from "../session/schema"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "blackboard"

export const description = `Maintain a shared key-value blackboard scoped to this session tree.

All agents in the same session tree (the lead and its subagents) share one blackboard. Use it to hand off intermediate artifacts, plans, or findings without repeating them in every prompt.

Usage notes:
1. \`put\` writes a value; \`mode: "set"\` (default) overwrites, \`mode: "append"\` adds a new section to the existing value.
2. \`get\` reads one key; \`list\` enumerates keys (optionally filtered by a \`key\` prefix); \`delete\` removes a key.
3. Values are plain text (markdown is fine). Very large values and too many keys are rejected.
4. Use \`if_version\` for compare-and-swap so concurrent writers do not clobber each other; \`put\` returns the new version.
5. Agree on key names with the lead before writing (for example \`plan/step1\`, \`result/tester\`).`

export const Input = Schema.Struct({
  op: Schema.Literals(["put", "get", "list", "delete"]).annotate({ description: "Operation to perform" }),
  key: optional(Schema.String).annotate({
    description: "Blackboard key. Required for get/delete; used as a prefix for list",
  }),
  value: optional(Schema.String).annotate({ description: "Value to write (required for put)" }),
  mode: optional(Schema.Literals(["set", "append"])).annotate({
    description: "put mode: set (default) overwrites, append adds to the existing value",
  }),
  if_version: optional(Schema.Number).annotate({
    description: "Compare-and-swap guard: only write when the current version matches",
  }),
})

export const Entry = Schema.Struct({
  rootSessionID: SessionSchema.ID,
  key: Schema.String,
  value: Schema.String,
  authorSessionID: optional(SessionSchema.ID),
  authorAgent: optional(Schema.String),
  version: Schema.Int,
  timeCreated: Schema.Finite,
  timeUpdated: Schema.Finite,
})

export const Output = Schema.Struct({
  op: Schema.Literals(["put", "get", "list", "delete"]),
  key: optional(Schema.String),
  version: optional(Schema.Int),
  found: optional(Schema.Boolean),
  deleted: optional(Schema.Boolean),
  entry: optional(Entry),
  entries: optional(Schema.Array(Entry)),
})
export type Output = typeof Output.Type

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const board = yield* Blackboard.Service
    const permission = yield* PermissionV2.Service

    const run = Effect.fn("BlackboardTool.execute")(function* (input: typeof Input.Type, context: Tool.Context) {
      yield* permission
        .assert({
          action: name,
          resources: ["*"],
          save: ["*"],
          sessionID: context.sessionID,
          agent: context.agent,
          source: { type: "tool", messageID: context.assistantMessageID, callID: context.toolCallID },
        })
        .pipe(Effect.mapError(() => new ToolFailure({ message: "Permission denied: blackboard" })))

      switch (input.op) {
        case "put": {
          if (!input.key) return yield* new ToolFailure({ message: "blackboard put requires a key" })
          if (input.value === undefined) return yield* new ToolFailure({ message: "blackboard put requires a value" })
          const entry = yield* board.put({
            sessionID: context.sessionID,
            key: input.key,
            value: input.value,
            mode: input.mode,
            ifVersion: input.if_version,
            authorSessionID: context.sessionID,
            authorAgent: context.agent,
          })
          return { op: "put" as const, key: entry.key, version: entry.version }
        }
        case "get": {
          if (!input.key) return yield* new ToolFailure({ message: "blackboard get requires a key" })
          const entry = yield* board.get({ sessionID: context.sessionID, key: input.key })
          if (!entry) return { op: "get" as const, key: input.key, found: false }
          return { op: "get" as const, key: input.key, found: true, entry }
        }
        case "list": {
          const entries = yield* board.list({
            sessionID: context.sessionID,
            ...(input.key === undefined ? {} : { prefix: input.key }),
          })
          return { op: "list" as const, entries }
        }
        case "delete": {
          if (!input.key) return yield* new ToolFailure({ message: "blackboard delete requires a key" })
          yield* board.remove({ sessionID: context.sessionID, key: input.key })
          return { op: "delete" as const, key: input.key, deleted: true }
        }
      }
      return yield* new ToolFailure({ message: "Unsupported blackboard operation" })
    })

    yield* tools
      .register({
        [name]: Tool.make({
          description,
          input: Input,
          output: Output,
          toModelOutput: ({ output }) => [{ type: "text", text: JSON.stringify(output) }],
          execute: (input, context) =>
            run(input, context).pipe(
              Effect.catchTag("SessionBlackboard.Error", (error) =>
                Effect.fail(new ToolFailure({ message: error.message })),
              ),
              Effect.catchTag("Session.NotFoundError", (error) =>
                Effect.fail(new ToolFailure({ message: `Blackboard session not found: ${error.sessionID}` })),
              ),
            ),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/blackboard",
  layer,
  deps: [ToolRegistry.node, PermissionV2.node, Blackboard.node],
})
