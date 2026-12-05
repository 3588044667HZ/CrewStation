import { LayerNode } from "@crewstation/core/effect/layer-node"
import { Flag } from "@crewstation/core/flag/flag"
import { ConfigPermissionV1 } from "@crewstation/core/v1/config/permission"
import { InstanceState } from "@/effect/instance-state"
import { Wildcard } from "@crewstation/core/util/wildcard"
import { Deferred, Duration, Effect, Layer, Context, Option } from "effect"
import { Config } from "@/config/config"
import { SessionSchema } from "@crewstation/core/session/schema"
import { SessionStore } from "@crewstation/core/session/store"
import os from "os"
import { PermissionV1 } from "@crewstation/core/v1/permission"
import { EventV2Bridge } from "@/event-v2-bridge"

export const Event = PermissionV1.Event

const DEFAULT_PERMISSION_TIMEOUT = Duration.minutes(10)

function permissionTimeout() {
  const value = Flag.OPENCODE_PERMISSION_TIMEOUT
  if (!value) return DEFAULT_PERMISSION_TIMEOUT
  const ms = Number(value)
  return Number.isFinite(ms) && ms > 0 ? Duration.millis(ms) : DEFAULT_PERMISSION_TIMEOUT
}

export interface Interface {
  readonly ask: (input: PermissionV1.AskInput) => Effect.Effect<void, PermissionV1.Error>
  readonly reply: (input: PermissionV1.ReplyInput) => Effect.Effect<void, PermissionV1.NotFoundError>
  readonly list: () => Effect.Effect<ReadonlyArray<PermissionV1.Request>>
}

interface PendingEntry {
  info: PermissionV1.Request
  ruleset: PermissionV1.Ruleset
  deferred: Deferred.Deferred<void, PermissionV1.RejectedError | PermissionV1.CorrectedError>
}

interface State {
  directory: string
  pending: Map<PermissionV1.ID, PendingEntry>
  approved: Map<PermissionV1.Request["sessionID"], PermissionV1.Rule[]>
}

type AutoApprove =
  | boolean
  | {
      global?: boolean
      directories?: Record<string, boolean>
      sessions?: Record<string, boolean>
    }

function autoApproveScope(
  value: AutoApprove | undefined,
  sessionIDs: readonly string[],
  directory: string,
): PermissionV1.AutoApproveScope | undefined {
  if (value === true) return "global"
  if (!value || typeof value === "boolean") return undefined
  for (const sessionID of sessionIDs) {
    const session = value.sessions?.[sessionID]
    if (session === true) return "session"
    if (session === false) return undefined
  }
  const scoped = value.directories?.[directory]
  if (scoped === true) return "directory"
  if (scoped === false) return undefined
  return value.global === true ? "global" : undefined
}

export function evaluate(permission: string, pattern: string, ...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule {
  return (
    rulesets
      .flat()
      .findLast((rule) => Wildcard.match(permission, rule.permission) && Wildcard.match(pattern, rule.pattern)) ?? {
      action: "ask",
      permission,
      pattern: "*",
    }
  )
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Permission") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const sessions = yield* SessionStore.Service

    const sessionLineage = Effect.fnUntraced(function* (sessionID: PermissionV1.Request["sessionID"]) {
      const ids: string[] = []
      const seen = new Set<string>()
      let current: PermissionV1.Request["sessionID"] | undefined = sessionID
      while (current !== undefined && !seen.has(current)) {
        seen.add(current)
        ids.push(current)
        const info: SessionSchema.Info | undefined = yield* sessions.get(current)
        current = info?.parentID
      }
      return ids
    })

    const states = new Set<State>()
    const state = yield* InstanceState.make<State>(
      Effect.fn("Permission.state")(function* (ctx) {
        const state: State = {
          directory: ctx.directory,
          pending: new Map<PermissionV1.ID, PendingEntry>(),
          approved: new Map(),
        }
        states.add(state)

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            states.delete(state)
            for (const item of state.pending.values()) {
              yield* Deferred.fail(item.deferred, new PermissionV1.RejectedError())
            }
            state.pending.clear()
          }),
        )

        return state
      }),
    )

    const revalidate = Effect.fnUntraced(function* (state: State) {
      const config = yield* Effect.serviceOption(Config.Service)
      if (Option.isNone(config)) return
      const value = yield* config.value
        .getGlobal()
        .pipe(Effect.catch(() => Effect.succeed(undefined)))
      if (!value) return

      for (const [id, item] of [...state.pending]) {
        if (!state.pending.has(id)) continue
        const lineage = yield* sessionLineage(item.info.sessionID)
        const scope = autoApproveScope(value.auto_approve, lineage, state.directory)
        if (!scope) continue
        state.pending.delete(id)
        yield* events.publish(Event.AutoApproved, { ...item.info, scope })
        yield* events.publish(Event.Replied, {
          sessionID: item.info.sessionID,
          requestID: id,
          reply: "once",
        })
        yield* Deferred.succeed(item.deferred, undefined)
      }
    })

    const unsubscribe = yield* events.listen((event) => {
      if (event.type !== Event.PolicyUpdated.type) return Effect.void
      return Effect.forEach([...states], revalidate, { discard: true })
    })
    yield* Effect.addFinalizer(() => unsubscribe)

    const ask = Effect.fn("Permission.ask")(function* (input: PermissionV1.AskInput) {
      const { approved, pending } = yield* InstanceState.get(state)
      const { ruleset, ...request } = input
      const sessionApproved = approved.get(request.sessionID) ?? []
      const directory = yield* InstanceState.directory
      let needsAsk = false

      for (const pattern of request.patterns) {
        const rule = evaluate(request.permission, pattern, sessionApproved, ruleset)
        yield* Effect.logInfo("evaluated", { permission: request.permission, pattern, action: rule })
        if (rule.action === "deny") {
          return yield* new PermissionV1.DeniedError({
            ruleset: ruleset.filter((rule) => Wildcard.match(request.permission, rule.permission)),
          })
        }
        if (rule.action === "allow") continue
        needsAsk = true
      }

      if (!needsAsk) return

      const id = request.id ?? PermissionV1.ID.ascending()
      const info: PermissionV1.Request = {
        id,
        sessionID: request.sessionID,
        permission: request.permission,
        patterns: request.patterns,
        metadata: request.metadata,
        always: request.always,
        tool: request.tool,
      }

      const lineage = yield* sessionLineage(request.sessionID)
      const config = yield* Effect.serviceOption(Config.Service)
      const autoApprove = yield* Option.match(config, {
        onNone: () => Effect.succeed(undefined),
        onSome: (service) =>
          service.getGlobal().pipe(
            Effect.map((value) => autoApproveScope(value.auto_approve, lineage, directory)),
            Effect.catch(() => Effect.succeed(undefined)),
          ),
      })
      if (autoApprove) {
        yield* Effect.logInfo("auto-approved", {
          permission: request.permission,
          patterns: request.patterns,
          sessionID: request.sessionID,
          directory,
          scope: autoApprove,
        })
        yield* events.publish(Event.AutoApproved, { ...info, scope: autoApprove })
        return
      }

      yield* Effect.logInfo("asking", { id, permission: info.permission, patterns: info.patterns })

      const deferred = yield* Deferred.make<void, PermissionV1.RejectedError | PermissionV1.CorrectedError>()
      pending.set(id, { info, ruleset, deferred })
      yield* events.publish(Event.Asked, info)
      return yield* Effect.ensuring(
        Effect.gen(function* () {
          const result = yield* Deferred.await(deferred).pipe(Effect.timeoutOption(permissionTimeout()))
          if (Option.isSome(result)) return
          yield* Effect.logWarning("permission request timed out", {
            id,
            permission: info.permission,
            patterns: info.patterns,
            timeout: Flag.OPENCODE_PERMISSION_TIMEOUT ?? "default",
          })
          yield* events.publish(Event.Replied, {
            sessionID: info.sessionID,
            requestID: id,
            reply: "reject",
          })
          return yield* new PermissionV1.TimedOutError()
        }),
        Effect.sync(() => {
          pending.delete(id)
        }),
      )
    })

    const reply = Effect.fn("Permission.reply")(function* (input: PermissionV1.ReplyInput) {
      const { approved, pending } = yield* InstanceState.get(state)
      const existing = pending.get(input.requestID)
      if (!existing) return yield* new PermissionV1.NotFoundError({ requestID: input.requestID })

      pending.delete(input.requestID)
      yield* events.publish(Event.Replied, {
        sessionID: existing.info.sessionID,
        requestID: existing.info.id,
        reply: input.reply,
      })

      if (input.reply === "reject") {
        yield* Deferred.fail(
          existing.deferred,
          input.message
            ? new PermissionV1.CorrectedError({ feedback: input.message })
            : new PermissionV1.RejectedError(),
        )

        for (const [id, item] of pending.entries()) {
          if (item.info.sessionID !== existing.info.sessionID) continue
          pending.delete(id)
          yield* events.publish(Event.Replied, {
            sessionID: item.info.sessionID,
            requestID: item.info.id,
            reply: "reject",
          })
          yield* Deferred.fail(item.deferred, new PermissionV1.RejectedError())
        }
        return
      }

      yield* Deferred.succeed(existing.deferred, undefined)
      if (input.reply === "once") return

      const sessionApproved = approved.get(existing.info.sessionID) ?? []
      for (const pattern of existing.info.always) {
        if (
          sessionApproved.some(
            (rule) =>
              rule.permission === existing.info.permission && rule.pattern === pattern && rule.action === "allow",
          )
        )
          continue
        sessionApproved.push({
          permission: existing.info.permission,
          pattern,
          action: "allow",
        })
      }
      approved.set(existing.info.sessionID, sessionApproved)

      for (const [id, item] of pending.entries()) {
        if (item.info.sessionID !== existing.info.sessionID) continue
        const ok = item.info.patterns.every(
          (pattern) => evaluate(item.info.permission, pattern, sessionApproved, item.ruleset).action === "allow",
        )
        if (!ok) continue
        pending.delete(id)
        yield* events.publish(Event.Replied, {
          sessionID: item.info.sessionID,
          requestID: item.info.id,
          reply: "always",
        })
        yield* Deferred.succeed(item.deferred, undefined)
      }
    })

    const list = Effect.fn("Permission.list")(function* () {
      const pending = (yield* InstanceState.get(state)).pending
      return Array.from(pending.values(), (item) => item.info)
    })

    return Service.of({ ask, reply, list })
  }),
)

function expand(pattern: string): string {
  if (pattern.startsWith("~/")) return os.homedir() + pattern.slice(1)
  if (pattern === "~") return os.homedir()
  if (pattern.startsWith("$HOME/")) return os.homedir() + pattern.slice(5)
  if (pattern.startsWith("$HOME")) return os.homedir() + pattern.slice(5)
  return pattern
}

export function fromConfig(permission: ConfigPermissionV1.Info) {
  const ruleset: PermissionV1.Rule[] = []
  for (const [key, value] of Object.entries(permission)) {
    if (typeof value === "string") {
      ruleset.push({ permission: key, action: value, pattern: "*" })
      continue
    }
    ruleset.push(
      ...Object.entries(value).map(([pattern, action]) => ({ permission: key, pattern: expand(pattern), action })),
    )
  }
  return ruleset
}

export function merge(...rulesets: PermissionV1.Ruleset[]): PermissionV1.Rule[] {
  return rulesets.flat()
}

export function disabled(tools: string[], ruleset: PermissionV1.Ruleset): Set<string> {
  const edits = ["edit", "write", "apply_patch"]
  const reads = ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]
  return new Set(
    tools.filter((tool) => {
      const permission = edits.includes(tool) ? "edit" : reads.includes(tool) ? "read" : tool
      const rule = ruleset.findLast((rule) => Wildcard.match(permission, rule.permission))
      return rule?.pattern === "*" && rule.action === "deny"
    }),
  )
}

export function visibleTools<T>(tools: Record<string, T>, ruleset: PermissionV1.Ruleset): Record<string, T> {
  const hidden = disabled(Object.keys(tools), ruleset)
  return Object.fromEntries(Object.entries(tools).filter(([name]) => !hidden.has(name)))
}

export const node = LayerNode.make({ service: Service, layer: layer, deps: [EventV2Bridge.node, SessionStore.node] })

export * as Permission from "."
