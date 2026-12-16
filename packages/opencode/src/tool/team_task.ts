import * as Tool from "./tool"
import DESCRIPTION from "./team_task.txt"
import { TeamTask } from "@/session/team-task"
import { TeamExperiment } from "@/session/team-experiment"
import { Effect, Schema } from "effect"

const id = "team_task"

export const Parameters = Schema.Struct({
  action: Schema.Literals(["create", "update", "get", "list"]).annotate({
    description: "Task board operation",
  }),
  task_id: Schema.optional(Schema.String).annotate({
    description: "Task id for update/get",
  }),
  subject: Schema.optional(Schema.String).annotate({
    description: "Short task subject (create/update)",
  }),
  description: Schema.optional(Schema.String).annotate({
    description: "Detailed task description",
  }),
  status: Schema.optional(TeamTask.Status).annotate({
    description: "Task status: pending, in_progress, completed",
  }),
  owner: Schema.optional(Schema.String).annotate({
    description: "Owner name or member session id; empty string clears owner",
  }),
  blocked_by: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "create: task ids this task depends on",
  }),
  add_blocked_by: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "update: add dependency task ids",
  }),
  remove_blocked_by: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "update: remove dependency task ids",
  }),
  evidence: Schema.optional(Schema.String).annotate({
    description: "Concrete result, artifact, or verification evidence",
  }),
  version: Schema.optional(Schema.Number).annotate({
    description: "update: compare-and-swap expected version",
  }),
})

export const TeamTaskTool = Tool.define(
  id,
  Effect.gen(function* () {
    const tasks = yield* TeamTask.Service

    const run = Effect.fn("TeamTaskTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      yield* ctx.ask({ permission: id, patterns: ["*"], always: ["*"], metadata: { action: params.action } })

      if (params.action === "list") {
        const list = yield* tasks.list({ sessionID: ctx.sessionID })
        return {
          title: `team_task list (${list.length})`,
          metadata: { count: list.length },
          output: renderList(list),
        }
      }

      if (params.action === "get") {
        if (!params.task_id) return yield* Effect.fail(new Error("team_task get requires task_id"))
        const task = yield* tasks.get({ sessionID: ctx.sessionID, taskID: params.task_id })
        if (!task) return yield* Effect.fail(new Error(`Task not found: ${params.task_id}`))
        return {
          title: `team_task get ${task.id}`,
          metadata: { taskID: task.id, status: task.status, version: task.version },
          output: renderTask(task),
        }
      }

      if (params.action === "create") {
        if (!params.subject) return yield* Effect.fail(new Error("team_task create requires subject"))
        const task = yield* tasks.create({
          sessionID: ctx.sessionID,
          subject: params.subject,
          description: params.description,
          owner: params.owner,
          blockedBy: params.blocked_by,
          evidence: params.evidence,
          authorSessionID: ctx.sessionID,
          authorAgent: ctx.agent,
        })
        yield* TeamExperiment.record({
          type: "team.board",
          rootSessionID: task.rootSessionID,
          action: "create",
          taskID: task.id,
          status: task.status,
          ...(task.owner === undefined ? {} : { owner: task.owner }),
        })
        return {
          title: `team_task create ${task.id}`,
          metadata: { taskID: task.id, status: task.status, version: task.version },
          output: renderTask(task),
        }
      }

      if (!params.task_id) return yield* Effect.fail(new Error("team_task update requires task_id"))
      const task = yield* tasks.update({
        sessionID: ctx.sessionID,
        taskID: params.task_id,
        expectedVersion: params.version,
        subject: params.subject,
        description: params.description,
        status: params.status,
        owner: params.owner,
        addBlockedBy: params.add_blocked_by,
        removeBlockedBy: params.remove_blocked_by,
        evidence: params.evidence,
      })
      yield* TeamExperiment.record({
        type: "team.board",
        rootSessionID: task.rootSessionID,
        action: "update",
        taskID: task.id,
        status: task.status,
        version: task.version,
        blockedBy: task.blockedBy,
        ...(task.owner === undefined ? {} : { owner: task.owner }),
      })
      return {
        title: `team_task update ${task.id}`,
        metadata: { taskID: task.id, status: task.status, version: task.version },
        output: renderTask(task),
      }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(
          Effect.orDie,
          Effect.map((result): Tool.ExecuteResult => result),
        ),
    }
  }),
)

function renderList(tasks: readonly TeamTask.Task[]) {
  return [`<team_tasks count="${tasks.length}">`, ...tasks.map(renderTask), "</team_tasks>"].join("\n")
}

function renderTask(task: TeamTask.Task) {
  return [
    `<team_task id="${task.id}" status="${task.status}" version="${task.version}"${task.owner === undefined ? "" : ` owner="${quote(task.owner)}"`}>`,
    `subject: ${task.subject}`,
    ...(task.description ? [`description: ${task.description}`] : []),
    ...(task.blockedBy.length > 0 ? [`blocked_by: ${task.blockedBy.join(", ")}`] : []),
    ...(task.evidence ? [`evidence: ${task.evidence}`] : []),
    "</team_task>",
  ].join("\n")
}

function quote(value: string) {
  return value.replace(/["\r\n]+/g, " ").trim()
}
