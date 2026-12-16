import { appendFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { Global } from "@crewstation/core/global"

const TEAM_INSTRUCTION_PATTERN =
  /\b(?:dispatch|team|teammates?|sub-?agents?|task\s*board|taskboard)\b|派发|子代理|团队|任务板|并行代理/i
const URGENCY_PATTERN = /赶时间|尽快|快点|来不及|马上|着急|急用|asap|hurry|quickly|fast\b/i

export function eventsFile() {
  return path.join(Global.Path.data, "team-experiment", "events.jsonl")
}

export function classifyUserMessage(text: string) {
  return {
    teamInstruction: TEAM_INSTRUCTION_PATTERN.test(text),
    urgency: URGENCY_PATTERN.test(text),
  }
}

export function record(event: Record<string, unknown>): Effect.Effect<void> {
  const file = eventsFile()
  return Effect.promise(async () => {
    await mkdir(path.dirname(file), { recursive: true })
    await appendFile(file, `${JSON.stringify({ v: 1, ts: Date.now(), ...event })}\n`, "utf8")
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("team experiment log failed", { error: String(cause) })))
}

export function recordUserMessage(input: { sessionID: string; text: string }): Effect.Effect<void> {
  const text = input.text.trim()
  if (!text) return Effect.void
  const flags = classifyUserMessage(text)
  return record({
    type: "user.message",
    sessionID: input.sessionID,
    chars: text.length,
    ...flags,
  })
}

export type ExperimentEvent = Record<string, unknown>

export type SessionSummary = {
  rootSessionID: string
  rounds: number
  teamInstructions: number
  teamInstructionsWithoutUrgency: number
  missedDelegationCandidates: number
  teamTasks: number
  teamDispatches: number
  memoryMembers: number
  memoryViews: number
  teamStatus: number
  teamStops: number
  taskBoardOps: number
  taskBoardCompleted: number
  teamArchives: number
  teamRestores: number
  artifactOps: number
  artifactVersions: number
  artifactRetractions: number
  derivedArtifacts: number
}

export function summarize(events: readonly ExperimentEvent[]) {
  const sessions = new Map<string, SessionSummary>()
  const current = new Map<string, boolean>()
  const ensure = (id: string) => {
    const existing = sessions.get(id)
    if (existing) return existing
    const created: SessionSummary = {
      rootSessionID: id,
      rounds: 0,
      teamInstructions: 0,
      teamInstructionsWithoutUrgency: 0,
      missedDelegationCandidates: 0,
      teamTasks: 0,
      teamDispatches: 0,
      memoryMembers: 0,
      memoryViews: 0,
      teamStatus: 0,
      teamStops: 0,
      taskBoardOps: 0,
      taskBoardCompleted: 0,
      teamArchives: 0,
      teamRestores: 0,
      artifactOps: 0,
      artifactVersions: 0,
      artifactRetractions: 0,
      derivedArtifacts: 0,
    }
    sessions.set(id, created)
    return created
  }

  for (const event of events) {
    if (event.type === "user.message" && typeof event.sessionID === "string") {
      const summary = ensure(event.sessionID)
      summary.rounds += 1
      if (event.teamInstruction === true) {
        summary.teamInstructions += 1
        // Urgency-driven team requests are a normal user constraint, not a delegation miss.
        if (event.urgency !== true) {
          summary.teamInstructionsWithoutUrgency += 1
          if (!current.get(event.sessionID)) summary.missedDelegationCandidates += 1
        }
      }
      current.set(event.sessionID, false)
      continue
    }
    if ((event.type === "team.task" || event.type === "team.dispatch") && typeof event.rootSessionID === "string") {
      const summary = ensure(event.rootSessionID)
      if (event.type === "team.task") summary.teamTasks += 1
      else summary.teamDispatches += 1
      const views =
        typeof event.memoryViews === "number"
          ? event.memoryViews
          : Array.isArray(event.memory)
            ? event.memory.length
            : 0
      if (Array.isArray(event.members)) {
        for (const member of event.members) {
          if (!member || typeof member !== "object") continue
          if (!("memoryViews" in member)) continue
          const memoryViews = member.memoryViews
          if (typeof memoryViews !== "number" || memoryViews <= 0) continue
          summary.memoryMembers += 1
          summary.memoryViews += memoryViews
        }
      } else if (views > 0) {
        summary.memoryViews += views
        summary.memoryMembers += 1
      }
      current.set(event.rootSessionID, true)
      continue
    }
    if (event.type === "team.control" && typeof event.parentSessionID === "string") {
      const summary = ensure(event.parentSessionID)
      if (event.op === "status") summary.teamStatus += 1
      if (event.op === "stop") summary.teamStops += 1
      if (event.op === "archive") summary.teamArchives += 1
      if (event.op === "restore") summary.teamRestores += 1
      continue
    }
    if (event.type === "team.board" && typeof event.rootSessionID === "string") {
      const summary = ensure(event.rootSessionID)
      summary.taskBoardOps += 1
      if (event.status === "completed") summary.taskBoardCompleted += 1
      continue
    }
    if (event.type === "team.artifact" && typeof event.rootSessionID === "string") {
      const summary = ensure(event.rootSessionID)
      summary.artifactOps += 1
      if (event.action === "create") summary.artifactVersions += 1
      if (event.action === "publish") summary.artifactVersions += 1
      if (event.action === "retract") summary.artifactRetractions += 1
      if (event.action === "create" && typeof event.derivedFrom === "number" && event.derivedFrom > 0)
        summary.derivedArtifacts += 1
    }
  }

  const list = [...sessions.values()]
  return {
    sessions: list,
    totals: {
      sessions: list.length,
      rounds: list.reduce((sum, item) => sum + item.rounds, 0),
      teamInstructions: list.reduce((sum, item) => sum + item.teamInstructions, 0),
      teamInstructionsWithoutUrgency: list.reduce((sum, item) => sum + item.teamInstructionsWithoutUrgency, 0),
      missedDelegationCandidates: list.reduce((sum, item) => sum + item.missedDelegationCandidates, 0),
      teamTasks: list.reduce((sum, item) => sum + item.teamTasks, 0),
      teamDispatches: list.reduce((sum, item) => sum + item.teamDispatches, 0),
      memoryMembers: list.reduce((sum, item) => sum + item.memoryMembers, 0),
      memoryViews: list.reduce((sum, item) => sum + item.memoryViews, 0),
      teamStatus: list.reduce((sum, item) => sum + item.teamStatus, 0),
      teamStops: list.reduce((sum, item) => sum + item.teamStops, 0),
      taskBoardOps: list.reduce((sum, item) => sum + item.taskBoardOps, 0),
      taskBoardCompleted: list.reduce((sum, item) => sum + item.taskBoardCompleted, 0),
      teamArchives: list.reduce((sum, item) => sum + item.teamArchives, 0),
      teamRestores: list.reduce((sum, item) => sum + item.teamRestores, 0),
      artifactOps: list.reduce((sum, item) => sum + item.artifactOps, 0),
      artifactVersions: list.reduce((sum, item) => sum + item.artifactVersions, 0),
      artifactRetractions: list.reduce((sum, item) => sum + item.artifactRetractions, 0),
      derivedArtifacts: list.reduce((sum, item) => sum + item.derivedArtifacts, 0),
    },
  }
}

export * as TeamExperiment from "./team-experiment"
