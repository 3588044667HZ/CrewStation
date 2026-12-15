/// <reference path="../markdown.d.ts" />

export * as SkillPlugin from "./skill"

import { define } from "./internal"
import { Effect } from "effect"
import { AbsolutePath } from "../schema"
import { SkillV2 } from "../skill"
import customizeCrewstationContent from "./skill/customize-crewstation.md" with { type: "text" }

export const CustomizeCrewstationContent = customizeCrewstationContent

export const Plugin = define({
  id: "skill",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.skill.transform((draft) => {
      draft.source(
        SkillV2.EmbeddedSource.make({
          type: "embedded",
          skill: SkillV2.Info.make({
            name: "customize-crewstation",
            description:
              "Use ONLY when the user is editing or creating CrewStation's own configuration: crewstation.json, crewstation.jsonc, files under .crewstation/, or files under ~/.config/crewstation/. Also use when creating or fixing CrewStation agents, subagents, commands, skills, plugins, MCP servers, or permission rules. Do not use for the user's own application code, or for any project that is not configuring CrewStation itself.",
            location: AbsolutePath.make("/builtin/customize-crewstation.md"),
            content: CustomizeCrewstationContent,
          }),
        }),
      )
    })
  }),
})
