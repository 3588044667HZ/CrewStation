import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadModelSnapshot } from "./models-snapshot"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const dir = path.resolve(__dirname, "..")

const defaultHooks = path.join(__dirname, "models-snapshot.hooks.json")
const hooksPath =
  process.env.MODELS_SNAPSHOT_HOOKS ?? ((await Bun.file(defaultHooks).exists()) ? defaultHooks : undefined)

const snapshot = await loadModelSnapshot({
  cwd: dir,
  hooksPath,
  fallbackPath: path.join(dir, "test", "tool", "fixtures", "models-api.json"),
})

export const modelsData = snapshot.text
export const modelsManifest = snapshot.manifest
