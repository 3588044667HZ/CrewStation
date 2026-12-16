import { LayerNode } from "@crewstation/core/effect/layer-node"
import { Database } from "@crewstation/core/database/database"
import { TeamTaskTable } from "@crewstation/core/session/sql"
import { Context, Effect, Layer, Schema } from "effect"
import { and, asc, eq } from "drizzle-orm"
import { ulid } from "ulid"
import { Session } from "./session"
import { rootOf } from "./tree"
import type { SessionID } from "./schema"

export const Status = Schema.Literals(["pending", "in_progress", "completed"])
export type Status = Schema.Schema.Type<typeof Status>

export type Task = {
  rootSessionID: SessionID
  id: string
  subject: string
  description: string
  status: Status
  owner?: string
  blockedBy: string[]
  evidence?: string
  version: number
  authorSessionID?: SessionID
  authorAgent?: string
  timeCreated: number
  timeUpdated: number
}

export interface Interface {
  readonly create: (input: {
    sessionID: SessionID
    subject: string
    description?: string
    owner?: string
    blockedBy?: readonly string[]
    evidence?: string
    authorSessionID?: SessionID
    authorAgent?: string
  }) => Effect.Effect<Task, Error>
  readonly update: (input: {
    sessionID: SessionID
    taskID: string
    expectedVersion?: number
    subject?: string
    description?: string
    status?: Status
    owner?: string
    addBlockedBy?: readonly string[]
    removeBlockedBy?: readonly string[]
    evidence?: string
  }) => Effect.Effect<Task, Error>
  readonly get: (input: { sessionID: SessionID; taskID: string }) => Effect.Effect<Task | undefined, Error>
  readonly list: (input: { sessionID: SessionID }) => Effect.Effect<Task[], Error>
  readonly unfinishedOwnedBy: (input: {
    sessionID: SessionID
    owners: readonly string[]
  }) => Effect.Effect<Task[], Error>
  readonly reconcileOwner: (input: {
    sessionID: SessionID
    owners: readonly string[]
    outcome: "completed" | "error" | "cancelled"
    note?: string
  }) => Effect.Effect<Task[], Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/TeamTask") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const sessions = yield* Session.Service

    const fromRow = (row: typeof TeamTaskTable.$inferSelect): Task => ({
      rootSessionID: row.root_session_id,
      id: row.id,
      subject: row.subject,
      description: row.description,
      status: row.status === "in_progress" || row.status === "completed" ? row.status : "pending",
      ...(row.owner === null ? {} : { owner: row.owner }),
      blockedBy: row.blocked_by,
      ...(row.evidence === null ? {} : { evidence: row.evidence }),
      version: row.version,
      ...(row.author_session_id === null ? {} : { authorSessionID: row.author_session_id }),
      ...(row.author_agent === null ? {} : { authorAgent: row.author_agent }),
      timeCreated: row.time_created,
      timeUpdated: row.time_updated,
    })

    const listRows = Effect.fnUntraced(function* (rootSessionID: SessionID) {
      return yield* db
        .select()
        .from(TeamTaskTable)
        .where(eq(TeamTaskTable.root_session_id, rootSessionID))
        .orderBy(asc(TeamTaskTable.time_created), asc(TeamTaskTable.id))
        .all()
        .pipe(Effect.orDie)
    })

    const getRow = Effect.fnUntraced(function* (rootSessionID: SessionID, taskID: string) {
      return yield* db
        .select()
        .from(TeamTaskTable)
        .where(and(eq(TeamTaskTable.root_session_id, rootSessionID), eq(TeamTaskTable.id, taskID)))
        .get()
        .pipe(Effect.orDie)
    })

    const create: Interface["create"] = Effect.fn("TeamTask.create")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const subject = input.subject.trim()
      if (!subject) return yield* Effect.fail(new Error("Task subject is required"))
      const blockedBy = unique(input.blockedBy ?? [])
      const rows = yield* listRows(root.id)
      const tasks = rows.map(fromRow)
      const invalid = validateDependencies(tasks, "", blockedBy)
      if (invalid) return yield* Effect.fail(new Error(invalid))
      const now = Date.now()
      const task: Task = {
        rootSessionID: root.id,
        id: `tsk_${ulid()}`,
        subject,
        description: input.description ?? "",
        status: "pending",
        ...(input.owner?.trim() ? { owner: input.owner.trim() } : {}),
        blockedBy,
        ...(input.evidence?.trim() ? { evidence: input.evidence } : {}),
        version: 1,
        ...(input.authorSessionID === undefined ? {} : { authorSessionID: input.authorSessionID }),
        ...(input.authorAgent === undefined ? {} : { authorAgent: input.authorAgent }),
        timeCreated: now,
        timeUpdated: now,
      }
      yield* db
        .insert(TeamTaskTable)
        .values({
          root_session_id: task.rootSessionID,
          id: task.id,
          subject: task.subject,
          description: task.description,
          status: task.status,
          owner: task.owner ?? null,
          blocked_by: task.blockedBy,
          evidence: task.evidence ?? null,
          version: task.version,
          author_session_id: task.authorSessionID ?? null,
          author_agent: task.authorAgent ?? null,
          time_created: task.timeCreated,
          time_updated: task.timeUpdated,
        })
        .run()
        .pipe(Effect.orDie)
      return task
    })

    const update: Interface["update"] = Effect.fn("TeamTask.update")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const row = yield* getRow(root.id, input.taskID)
      if (!row) return yield* Effect.fail(new Error(`Task not found: ${input.taskID}`))
      const current = fromRow(row)
      if (input.expectedVersion !== undefined && current.version !== input.expectedVersion)
        return yield* Effect.fail(
          new Error(`Task version conflict for "${input.taskID}": expected ${input.expectedVersion}, current ${current.version}`),
        )

      const rows = yield* listRows(root.id)
      const all = rows.map(fromRow)
      const subject = input.subject === undefined ? current.subject : input.subject.trim()
      if (!subject) return yield* Effect.fail(new Error("Task subject is required"))
      const status = input.status ?? current.status
      const blockedBy = unique([
        ...current.blockedBy.filter((id) => !(input.removeBlockedBy ?? []).includes(id)),
        ...(input.addBlockedBy ?? []),
      ])
      const invalid = validateDependencies(all, current.id, blockedBy)
      if (invalid) return yield* Effect.fail(new Error(invalid))
      if (hasCycle(all, current.id, blockedBy))
        return yield* Effect.fail(new Error(`Task dependency cycle detected for "${current.id}"`))
      if (status !== "pending") {
        const unfinished = blockedBy.filter((id) => all.find((task) => task.id === id)?.status !== "completed")
        if (unfinished.length > 0)
          return yield* Effect.fail(new Error(`Task "${current.id}" is blocked by unfinished tasks: ${unfinished.join(", ")}`))
      }

      const owner = input.owner === undefined ? current.owner : input.owner.trim() || undefined
      const description = input.description ?? current.description
      const evidence = input.evidence === undefined ? current.evidence : input.evidence || undefined
      const next: Task = {
        ...current,
        subject,
        description,
        status,
        ...(owner === undefined ? {} : { owner }),
        blockedBy,
        ...(evidence === undefined ? {} : { evidence }),
        version: current.version + 1,
        timeUpdated: Date.now(),
      }
      if (owner === undefined) delete next.owner
      if (evidence === undefined) delete next.evidence
      yield* db
        .update(TeamTaskTable)
        .set({
          subject: next.subject,
          description: next.description,
          status: next.status,
          owner: next.owner ?? null,
          blocked_by: next.blockedBy,
          evidence: next.evidence ?? null,
          version: next.version,
          time_updated: next.timeUpdated,
        })
        .where(and(eq(TeamTaskTable.root_session_id, root.id), eq(TeamTaskTable.id, current.id)))
        .run()
        .pipe(Effect.orDie)
      return next
    })

    const get: Interface["get"] = Effect.fn("TeamTask.get")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const row = yield* getRow(root.id, input.taskID)
      return row === undefined ? undefined : fromRow(row)
    })

    const list: Interface["list"] = Effect.fn("TeamTask.list")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const rows = yield* listRows(root.id)
      return rows.map(fromRow)
    })

    const unfinishedOwnedBy: Interface["unfinishedOwnedBy"] = Effect.fn("TeamTask.unfinishedOwnedBy")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const owners = new Set(input.owners)
      const rows = yield* listRows(root.id)
      return rows
        .map(fromRow)
        .filter((task) => task.status !== "completed" && task.owner !== undefined && owners.has(task.owner))
    })

    const reconcileOwner: Interface["reconcileOwner"] = Effect.fn("TeamTask.reconcileOwner")(function* (input) {
      const root = yield* rootOf(sessions, input.sessionID)
      const owners = new Set(input.owners.filter(Boolean))
      const rows = yield* listRows(root.id)
      const now = Date.now()
      const updated: Task[] = []
      for (const row of rows) {
        const current = fromRow(row)
        if (current.status === "completed" || !current.owner || !owners.has(current.owner)) continue
        const completed = input.outcome === "completed"
        const evidence = current.evidence ?? input.note
        const next: Task = {
          rootSessionID: current.rootSessionID,
          id: current.id,
          subject: current.subject,
          description: current.description,
          status: completed ? "completed" : "pending",
          ...(completed ? (current.owner ? { owner: current.owner } : {}) : {}),
          blockedBy: current.blockedBy,
          ...(evidence === undefined ? {} : { evidence }),
          version: current.version + 1,
          ...(current.authorSessionID === undefined ? {} : { authorSessionID: current.authorSessionID }),
          ...(current.authorAgent === undefined ? {} : { authorAgent: current.authorAgent }),
          timeCreated: current.timeCreated,
          timeUpdated: now,
        }
        yield* db
          .update(TeamTaskTable)
          .set({
            status: next.status,
            owner: next.owner ?? null,
            evidence: next.evidence ?? null,
            version: next.version,
            time_updated: next.timeUpdated,
          })
          .where(and(eq(TeamTaskTable.root_session_id, root.id), eq(TeamTaskTable.id, current.id)))
          .run()
          .pipe(Effect.orDie)
        updated.push(next)
      }
      return updated
    })

    return Service.of({ create, update, get, list, unfinishedOwnedBy, reconcileOwner })
  }),
)

function unique(values: readonly string[]) {
  return [...new Set(values.filter(Boolean))]
}

function validateDependencies(tasks: readonly Task[], selfID: string, blockedBy: readonly string[]) {
  for (const id of blockedBy) {
    if (selfID && id === selfID) return "A task cannot depend on itself"
    if (!tasks.some((task) => task.id === id)) return `Unknown blocking task: ${id}`
  }
  return undefined
}

function hasCycle(tasks: readonly Task[], selfID: string, blockedBy: readonly string[]) {
  const graph = new Map(tasks.map((task) => [task.id, task.blockedBy]))
  graph.set(selfID, [...blockedBy])
  const stack = [...blockedBy]
  const seen = new Set<string>()
  while (stack.length > 0) {
    const id = stack.pop()
    if (!id || seen.has(id)) continue
    if (id === selfID) return true
    seen.add(id)
    stack.push(...(graph.get(id) ?? []))
  }
  return false
}

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Session.node],
})

export * as TeamTask from "./team-task"
