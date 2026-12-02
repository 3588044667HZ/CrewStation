import { run as runTui, type TuiInput } from "@crewstation/tui"
import { Global } from "@crewstation/core/global"
import { AppNodeBuilder } from "@crewstation/core/effect/app-node-builder"
import { Effect } from "effect"

export function run(input: TuiInput) {
  return runTui(input).pipe(Effect.provide(AppNodeBuilder.build(Global.node)))
}
