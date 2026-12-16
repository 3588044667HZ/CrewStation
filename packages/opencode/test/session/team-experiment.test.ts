import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { Effect } from "effect"
import { TeamExperiment } from "../../src/session/team-experiment"

describe("session.team-experiment", () => {
  test("classifies explicit team instructions and urgency separately", () => {
    expect(TeamExperiment.classifyUserMessage("你可以 dispatch 一个子代理去查")).toEqual({
      teamInstruction: true,
      urgency: false,
    })
    expect(TeamExperiment.classifyUserMessage("赶时间，直接派个子代理并行查")).toEqual({
      teamInstruction: true,
      urgency: true,
    })
    expect(TeamExperiment.classifyUserMessage("继续实现这个函数")).toEqual({
      teamInstruction: false,
      urgency: false,
    })
  })

  test("counts missed-delegation candidates only for non-urgency team instructions without prior team action", () => {
    const summary = TeamExperiment.summarize([
      { type: "user.message", sessionID: "root-a", teamInstruction: false, urgency: false },
      { type: "team.task", rootSessionID: "root-a", memberSessionID: "child-1", memoryViews: 1 },
      { type: "user.message", sessionID: "root-a", teamInstruction: true, urgency: false },
      { type: "user.message", sessionID: "root-a", teamInstruction: true, urgency: false },
      { type: "user.message", sessionID: "root-b", teamInstruction: true, urgency: true },
      { type: "team.dispatch", rootSessionID: "root-b", members: [{ memoryViews: 0 }, { memoryViews: 2 }] },
      { type: "team.control", parentSessionID: "root-a", op: "status" },
      { type: "team.control", parentSessionID: "root-a", op: "stop" },
      { type: "team.control", parentSessionID: "root-a", op: "archive" },
      { type: "team.control", parentSessionID: "root-a", op: "restore" },
      { type: "team.board", rootSessionID: "root-a", action: "create", status: "pending" },
      { type: "team.board", rootSessionID: "root-a", action: "update", status: "completed" },
      { type: "team.artifact", rootSessionID: "root-a", action: "create", artifactID: "art_1", version: 1, derivedFrom: 0 },
      { type: "team.artifact", rootSessionID: "root-a", action: "publish", artifactID: "art_1", version: 2 },
      { type: "team.artifact", rootSessionID: "root-a", action: "create", artifactID: "art_2", version: 1, derivedFrom: 1 },
      { type: "team.artifact", rootSessionID: "root-a", action: "retract", artifactID: "art_1", version: 2 },
    ])

    const rootA = summary.sessions.find((item) => item.rootSessionID === "root-a")
    expect(rootA).toMatchObject({
      rounds: 3,
      teamInstructions: 2,
      teamInstructionsWithoutUrgency: 2,
      missedDelegationCandidates: 1,
      teamTasks: 1,
      memoryMembers: 1,
      memoryViews: 1,
      teamStatus: 1,
      teamStops: 1,
      teamArchives: 1,
      teamRestores: 1,
      taskBoardOps: 2,
      taskBoardCompleted: 1,
      artifactOps: 4,
      artifactVersions: 3,
      artifactRetractions: 1,
      derivedArtifacts: 1,
    })
    const rootB = summary.sessions.find((item) => item.rootSessionID === "root-b")
    expect(rootB).toMatchObject({
      rounds: 1,
      teamInstructions: 1,
      teamInstructionsWithoutUrgency: 0,
      missedDelegationCandidates: 0,
      teamDispatches: 1,
      memoryMembers: 1,
      memoryViews: 2,
    })
  })

  test("records root user messages into the experiment log", async () => {
    const sessionID = `ses_user_log_${Date.now()}`
    await Effect.runPromise(
      TeamExperiment.recordUserMessage({ sessionID, text: "你可以 dispatch 一个子代理去查，尽快" }),
    )
    const text = await readFile(TeamExperiment.eventsFile(), "utf8")
    const events = text
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const value: unknown = JSON.parse(line)
          return isEvent(value) ? [value] : []
        } catch {
          return []
        }
      })
      .filter((event) => event.sessionID === sessionID)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: "user.message",
      sessionID,
      teamInstruction: true,
      urgency: true,
    })
  })
})

function isEvent(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}
