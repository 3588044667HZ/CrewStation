#!/usr/bin/env bun

import { $ } from "bun"
import { rm } from "node:fs/promises"
import { Script } from "@crewstation/script"
import path from "path"
import { fileURLToPath } from "url"
import pkg from "../package.json"
import { generateEmbeddedWebUIBundle } from "./web-ui"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dir = path.resolve(__dirname, "..")

process.chdir(dir)

const generated = await import("./generate.ts")

const buildTime = process.env.OPENCODE_BUILD_TIME ?? new Date().toISOString()
const appDir = path.resolve(dir, "../app")
const skipEmbedWebUI =
  process.env.OPENCODE_SKIP_EMBED_WEB_UI === "1" || process.argv.includes("--skip-embed-web-ui")
const buildWebUI = process.argv.includes("--build-web-ui")

if (buildWebUI) await $`bun run build`.cwd(appDir)

const embeddedFileMap = skipEmbedWebUI ? undefined : await generateEmbeddedWebUIBundle(dir, appDir)
await rm(path.join(dir, "dist/node/web-ui"), { recursive: true, force: true })

const result = await Bun.build({
  target: "node",
  entrypoints: ["./src/node.ts"],
  outdir: "./dist/node",
  format: "esm",
  sourcemap: process.env.OPENCODE_SOURCEMAP === "0" ? false : "linked",
  external: ["jsonc-parser", "@lydell/node-pty"],
  naming: embeddedFileMap ? { asset: "web-ui/[name]-[hash].[ext]" } : undefined,
  define: {
    OPENCODE_MODELS_DEV: generated.modelsData,
    // 自编译构建没有 CI 注入的版本号，兜底用 package.json 的已发布版本，
    // 避免把未发布的 0.0.0-<channel>-<时间戳> 写进 InstallationVersion，
    // 导致 .opencode 依赖安装 pin 到不存在的 @opencode-ai/plugin 版本。
    OPENCODE_VERSION: `'${process.env.OPENCODE_VERSION ?? pkg.version}'`,
    OPENCODE_CHANNEL: `'${Script.channel}'`,
    OPENCODE_BUILD_ID: JSON.stringify(process.env.OPENCODE_BUILD_ID ?? "local"),
    OPENCODE_BUILD_TIME: JSON.stringify(buildTime),
  },
  files: {
    ...(embeddedFileMap ? { "opencode-web-ui.gen.ts": embeddedFileMap } : {}),
  },
})

if (
  embeddedFileMap &&
  !result.outputs.some((output) => output.kind === "asset" && /web-ui[\\/]index-[^\\/]+\.html$/.test(output.path))
) {
  throw new Error("Server bundle is missing the embedded Web UI")
}

console.log("Build complete")
