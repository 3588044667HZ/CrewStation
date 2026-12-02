import launch from "cross-spawn"
import { type ChildProcess, type StdioOptions, spawnSync } from "node:child_process"
import { accessSync, constants } from "node:fs"
import path from "node:path"

// Duplicated from `packages/opencode/src/util/process.ts` because the SDK cannot
// import `opencode` without creating a cycle (`opencode` depends on `@opencode-ai/sdk`).
export function stop(proc: ChildProcess) {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  if (process.platform === "win32" && proc.pid) {
    const out = spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true })
    if (!out.error && out.status === 0) return
  }
  proc.kill()
}

export function launchCli(args: string[], env: NodeJS.ProcessEnv, stdio?: StdioOptions) {
  return launch(commandExists("crewstation", args, env) ? "crewstation" : "opencode", args, {
    env,
    ...(stdio ? { stdio } : {}),
  })
}

type ParseCommand = (command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => { file?: string }

function commandExists(command: string, args: string[], env: NodeJS.ProcessEnv) {
  if (process.platform === "win32") {
    const parse = (launch as unknown as { _parse?: ParseCommand })._parse
    if (!parse) return true
    try {
      return Boolean(parse(command, [...args], { env }).file)
    } catch {
      return false
    }
  }

  for (const dir of (env.PATH ?? process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    try {
      accessSync(path.join(dir, command), constants.X_OK)
      return true
    } catch {
      continue
    }
  }
  return false
}

export function bindAbort(proc: ChildProcess, signal?: AbortSignal, onAbort?: () => void) {
  if (!signal) return () => {}
  const abort = () => {
    clear()
    stop(proc)
    onAbort?.()
  }
  const clear = () => {
    signal.removeEventListener("abort", abort)
    proc.off("exit", clear)
    proc.off("error", clear)
  }
  signal.addEventListener("abort", abort, { once: true })
  proc.on("exit", clear)
  proc.on("error", clear)
  if (signal.aborted) abort()
  return clear
}
