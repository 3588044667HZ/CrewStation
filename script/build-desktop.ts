#!/usr/bin/env bun
// Split desktop build pipeline:
//   backend  -> packages/opencode/dist/node + standalone CLI copied into desktop resources
//   frontend -> packages/app/dist + packages/desktop/out (embeds the backend bundle)
//   desk     -> electron-builder package/deploy using existing artifacts
//   all      -> backend + frontend + desk
// Headless server remains `bun run build:server` + `bun run deploy:headless`.

import { $ } from "bun"
import { cp, mkdir, readdir, stat } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const opencodeDir = path.join(root, "packages/opencode")
const desktopDir = path.join(root, "packages/desktop")
const appDir = path.join(root, "packages/app")
const backendStateFile = path.join(opencodeDir, "dist/node/.build.json")
const frontendStateFile = path.join(desktopDir, "out/.build.json")

type State = {
  readonly id: string
  readonly sha: string
  readonly dirty: boolean
  readonly time: string
  readonly builtAt: number
}

const args = process.argv.slice(2)
const mode = args[0]
const has = (name: string) => args.includes(`--${name}`)
const value = (name: string, fallback: string) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const help = `Usage: bun run script/build-desktop.ts <backend|frontend|desk|all|installer> [options]

  backend   build packages/app/dist, packages/opencode/dist/node, and copy the standalone CLI into packages/desktop/resources
  frontend  build packages/app/dist and packages/desktop/out (requires backend first)
  desk      package existing desktop artifacts without compiling (backend/frontend build IDs must match)
  all       run backend, frontend, desk; produces win-unpacked only
  installer run backend, frontend, desk and generate the NSIS installer

Options:
  --channel <dev|beta|prod>  build channel (default: env or dev)
  --semantic                require the semantic jar for backend/all/installer
  --no-semantic             skip the semantic jar for all/installer
  --deploy <dir>            copy the packaged output to <dir> (target app must be closed)
  -h, --help                show this help

Examples:
  bun run build:backend --semantic
  bun run build:frontend
  bun run build:desk --deploy E:/opencode-desktop-dev
  bun run build:desktop --semantic
  bun run build:installer
`

if (!mode || has("help") || mode === "-h" || mode === "--help") {
  console.log(help)
  process.exit(mode ? 0 : 2)
}
if (!["backend", "frontend", "desk", "all", "installer"].includes(mode)) {
  console.error(`unknown mode: ${mode}`)
  console.log(help)
  process.exit(2)
}
if (has("installer")) {
  console.error("--installer was removed; use `bun run build:installer`")
  process.exit(2)
}

const channel = (() => {
  const input = value("channel", process.env.OPENCODE_CHANNEL ?? "dev")
  if (input !== "dev" && input !== "beta" && input !== "prod") {
    console.error(`invalid channel: ${input}`)
    process.exit(2)
  }
  return input
})()
process.env.OPENCODE_CHANNEL = channel

const step = (name: string) => console.log(`\n==> ${name}`)

async function makeBuildId(): Promise<State> {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const time = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
  const stamp = `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
  const sha = (await $`git rev-parse --short HEAD`.cwd(root).text()).trim()
  const dirty = (await $`git status --porcelain`.cwd(root).text()).trim().length > 0
  return { id: `${stamp}-${sha}${dirty ? "-dirty" : ""}`, sha, dirty, time, builtAt: Date.now() }
}

async function readState(file: string): Promise<State | undefined> {
  const text = await Bun.file(file).text().catch(() => undefined)
  if (!text) return undefined
  try {
    const value = JSON.parse(text) as Partial<State>
    if (typeof value.id !== "string" || typeof value.sha !== "string" || typeof value.builtAt !== "number") return undefined
    return value as State
  } catch {
    return undefined
  }
}

async function writeState(file: string, state: State) {
  await mkdir(path.dirname(file), { recursive: true })
  await Bun.write(file, JSON.stringify({ ...state, builtAt: Date.now() }, null, 2) + "\n")
}

async function assertFresh(label: string, state: State, files: string[]) {
  for (const file of files) {
    const info = await stat(file).catch(() => undefined)
    if (!info?.isFile()) throw new Error(`${label} artifact missing: ${file}`)
    if (info.mtimeMs > state.builtAt + 5_000)
      throw new Error(`${label} artifacts changed after the build state was written; rebuild ${label} before packaging`)
  }
}

function platformTarget() {
  const platform = process.platform === "win32" ? "windows" : process.platform
  return `opencode-${platform}-${process.arch}`
}

function cliNames() {
  return process.platform === "win32"
    ? {
        built: "opencode.exe",
        resource: "opencode-cli.exe",
        aliasBuilt: "crewstation.exe",
        aliasResource: "crewstation-cli.exe",
      }
    : {
        built: "opencode",
        resource: "opencode-cli",
        aliasBuilt: "crewstation",
        aliasResource: "crewstation-cli",
      }
}

async function buildWebUI() {
  step("build Web UI (packages/app/dist)")
  await $`bun run build`.cwd(appDir)
}

async function backend(semantic: boolean, webUI = true) {
  const state = await makeBuildId()
  process.env.OPENCODE_BUILD_ID = state.id
  step(`backend build ${state.id}`)

  if (webUI) await buildWebUI()

  step("构建服务端 sidecar bundle (dist/node)")
  await $`bun script/build-node.ts`.cwd(opencodeDir)

  const names = cliNames()
  const binDir = path.join(opencodeDir, "dist-server", platformTarget(), "bin")
  const destination = path.join(desktopDir, "resources", names.resource)
  const aliasDestination = path.join(desktopDir, "resources", names.aliasResource)

  step("构建 standalone CLI (无内嵌 Web UI)")
  await $`bun run build:server --skip-install --no-web`.cwd(root)
  const built = path.join(binDir, names.built)
  const info = await stat(built).catch(() => undefined)
  if (!info?.isFile()) throw new Error(`standalone CLI missing: ${built}`)
  const aliasBuilt = path.join(binDir, names.aliasBuilt)
  const aliasInfo = await stat(aliasBuilt).catch(() => undefined)
  await cp(built, destination, { force: true })
  await cp(aliasInfo?.isFile() ? aliasBuilt : built, aliasDestination, { force: true })
  console.log(`  cli: ${destination} (${(info.size / 1e6).toFixed(1)} MB)`)
  console.log(`  cli alias: ${aliasDestination}`)
  if (semantic) {
    step("构建语义引擎 jar")
    await $`bun run script/build-semantic.ts --require`.cwd(root)
  }

  await writeState(backendStateFile, state)
  console.log(`\nbackend done: ${state.id}`)
}

async function frontend(webUI = true) {
  const backendState = await readState(backendStateFile)
  if (!backendState) throw new Error("missing backend build; run `bun run build:backend` first")
  process.env.OPENCODE_BUILD_ID = backendState.id
  step(`frontend build ${backendState.id}`)

  if (webUI) await buildWebUI()

  step("构建桌面 GUI (packages/desktop/out)")
  await $`bunx electron-vite build`.cwd(desktopDir)

  const serverFile = path.join(opencodeDir, "dist/node/node.js")
  const serverStat = await stat(serverFile).catch(() => undefined)
  if (!serverStat || serverStat.size < 1_000_000) throw new Error(`server bundle missing: ${serverFile}`)
  const chunksDir = path.join(desktopDir, "out/main/chunks")
  const chunks = (await readdir(chunksDir).catch(() => [])).filter((name) => /^node-.*\.js$/.test(name))
  if (chunks.length === 0) throw new Error(`GUI bundle missing embedded server chunk: ${chunksDir}`)
  const webUIFiles = await readdir(path.join(chunksDir, "web-ui")).catch(() => [])
  if (!webUIFiles.some((name) => /^index-.*\.html$/.test(name)))
    throw new Error(`GUI bundle missing embedded Web UI: ${path.join(chunksDir, "web-ui")}`)
  const newest = (
    await Promise.all(chunks.map(async (name) => ({ name, info: await stat(path.join(chunksDir, name)) })))
  ).toSorted((a, b) => b.info.mtimeMs - a.info.mtimeMs)[0]!
  if (newest.info.mtimeMs + 5_000 < serverStat.mtimeMs)
    throw new Error(`GUI bundle is stale: out/main/chunks/${newest.name} is older than dist/node/node.js`)

  await writeState(frontendStateFile, { ...backendState, builtAt: Date.now() })
  console.log(`\nfrontend done: ${backendState.id}`)
}

async function desk(installer: boolean, deployDir: string | undefined) {
  const backendState = await readState(backendStateFile)
  const frontendState = await readState(frontendStateFile)
  if (!backendState || !frontendState) throw new Error("missing backend/frontend build state")
  if (backendState.id !== frontendState.id)
    throw new Error(`build ID mismatch: backend=${backendState.id} frontend=${frontendState.id}`)
  const names = cliNames()
  await assertFresh("backend", backendState, [
    path.join(opencodeDir, "dist/node/node.js"),
    path.join(desktopDir, "resources", names.resource),
    path.join(desktopDir, "resources", names.aliasResource),
  ])
  await assertFresh("frontend", frontendState, [
    path.join(desktopDir, "out/main/index.js"),
    path.join(desktopDir, "out/main/sidecar.js"),
    path.join(desktopDir, "out/renderer/index.html"),
  ])
  step(`desktop package ${backendState.id}`)

  await $`bun ./scripts/copy-icons.ts ${channel}`.cwd(desktopDir)
  await $`bun ./scripts/copy-metainfo.ts ${channel}`.cwd(desktopDir)

  const platform = process.platform === "win32" ? "--win" : process.platform === "darwin" ? "--mac" : "--linux"
  const builderArgs = ["bunx", "electron-builder", platform, ...(installer ? [] : ["--dir"]), "--config", "electron-builder.config.ts"]
  console.log(`  ${builderArgs.join(" ")}`)
  const proc = Bun.spawn(builderArgs, { cwd: desktopDir, stdout: "inherit", stderr: "inherit" })
  const code = await proc.exited
  if (code !== 0) throw new Error(`electron-builder failed (${code})`)

  if (deployDir) {
    const source = path.join(desktopDir, "dist", process.platform === "win32" ? "win-unpacked" : process.platform === "darwin" ? "mac" : "linux-unpacked")
    const info = await stat(source).catch(() => undefined)
    if (!info?.isDirectory()) throw new Error(`packaged output missing: ${source}`)
    console.log("  提示：请先完全退出目标目录里的 CrewStation，否则文件占用会导致复制失败")
    await cp(source, path.resolve(deployDir), { recursive: true, force: true })
    console.log(`  deployed: ${path.resolve(deployDir)}`)
  }
  console.log(`\ndesktop package done: ${backendState.id}`)
}

async function all(installer: boolean) {
  await backend(!has("no-semantic"))
  await frontend(false)
  await desk(installer, value("deploy", ""))
}

try {
  if (mode === "backend") await backend(has("semantic"))
  if (mode === "frontend") await frontend()
  if (mode === "desk") await desk(false, value("deploy", ""))
  if (mode === "all") await all(false)
  if (mode === "installer") await all(true)
} catch (error) {
  console.error(`build failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
