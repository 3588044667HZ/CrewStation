import { Effect, Schema } from "effect"
import * as Tool from "./tool"
import * as ToolActivation from "./activation"

export const NAME = "fallback_option_direct"

// 语义工具失败时的统一回退提示；仅 edit_batch / blast_radius / read_view 在特定错误上追加。
export const FALLBACK_HINT = "hint: use the direct edit or write tool instead."

const DESCRIPTION = `Reveal definitions for deferred tools.

Call this when the default tool list cannot handle a task. It returns each deferred tool's description and parameter names, and enables those tools for later steps.`

export const Parameters = Schema.Struct({})

export type DirectTool = {
  readonly name: string
  readonly description: string
  readonly parameters: readonly string[]
}

const PREAMBLE = [
  "These tools have always existed; they are deferred from your default view.",
  "They are available after this call for later steps.",
] as const

const EMPTY = "No tools are currently deferred."

const EPILOGUE = "Use them only when the default tools cannot handle the task."

// 纯组装函数：生产调用传入注册表中的隐藏工具，测试可注入任意列表。
export function renderFallbackOptionDirect(tools: readonly DirectTool[]): string {
  const body =
    tools.length === 0
      ? EMPTY
      : tools
          .map((tool) => `── ${tool.name} ──\n${tool.description}\nParameters: ${tool.parameters.join(", ")}`)
          .join("\n\n")
  return `${PREAMBLE.join("\n")}\n\n${body}\n\n${EPILOGUE}`
}

export const create = (input: { readonly tools: readonly DirectTool[] }) =>
  Effect.gen(function* () {
    const info = yield* Tool.define(
      NAME,
      Effect.succeed({
        description: DESCRIPTION,
        parameters: Parameters,
        execute: (_params: unknown, ctx: Tool.Context) => {
          const names = input.tools.map((tool) => tool.name)
          ToolActivation.activate(ctx.sessionID, names)
          return Effect.succeed({
            title: NAME,
            metadata: { tools: names },
            output: renderFallbackOptionDirect(input.tools),
          })
        },
      }),
    )
    return yield* Tool.init(info)
  })

export * as FallbackOptionDirectTool from "./fallback-option-direct"
