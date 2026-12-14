import path from "node:path"

export type SnapshotModel = {
  id: string
  name: string
  [key: string]: unknown
}

export type SnapshotProviderInfo = {
  id?: string
  name?: string
  env?: string[]
  [key: string]: unknown
}

export type SnapshotProvider = SnapshotProviderInfo & {
  models?: Record<string, SnapshotModel>
}

export type ModelSnapshot = Record<string, SnapshotProvider>

export type ModelSnapshotHooks = {
  remove?: Array<{ provider: string; model?: string }>
  add?: Array<{ provider: string; providerInfo?: SnapshotProviderInfo; model: SnapshotModel }>
  rename?: Array<{ provider: string; model: string; name: string }>
  patch?: Array<{ provider: string; model: string; patch: Partial<SnapshotModel> }>
}

export type SnapshotSource =
  | { type: "path"; value: string }
  | { type: "url"; value: string }
  | { type: "fallback"; value: string }
  | { type: "empty" }

export type SnapshotManifest = {
  schemaVersion: 1
  source: SnapshotSource
  requestedSource?: string
  fetchedAt?: string
  sha256: string
  providers: number
  models: number
  hookFile?: string
  hookSha256?: string
  appliedHooks?: { remove: number; add: number; rename: number; patch: number }
  warnings: string[]
}

export type LoadModelSnapshotOptions = {
  cwd?: string
  env?: Record<string, string | undefined>
  path?: string
  url?: string
  fallbackPath?: string
  hooksPath?: string
  outputPath?: string
  strict?: boolean
  quiet?: boolean
}

export async function loadModelSnapshot(options: LoadModelSnapshotOptions = {}) {
  // Readable pipeline:
  // 1. choose source: explicit file -> URL -> local fallback -> empty
  // 2. parse/validate JSON
  // 3. apply declarative hooks in fixed order: remove, add, rename, patch
  // 4. produce final JSON plus a manifest with source/hash/hook results
  const cwd = options.cwd ?? process.cwd()
  const env = options.env ?? process.env
  const warnings: string[] = []
  const strict = options.strict ?? env.MODELS_SNAPSHOT_STRICT === "1"
  const fallbackPath =
    options.fallbackPath ??
    env.MODELS_SNAPSHOT_FALLBACK ??
    path.join(cwd, "test", "tool", "fixtures", "models-api.json")
  const configuredPath =
    options.path ??
    env.MODEL_SNAPSHOT_PATH ??
    env.MODELS_DEV_API_JSON ??
    env.MODELS_SNAPSHOT_PATH ??
    env.OPENCODE_MODELS_PATH
  const configuredUrl =
    options.url ?? env.MODEL_SNAPSHOT_URL ?? env.MODELS_SNAPSHOT_URL ?? env.OPENCODE_MODELS_URL
  const hooksPath = options.hooksPath ?? env.MODEL_SNAPSHOT_HOOKS ?? env.MODELS_SNAPSHOT_HOOKS
  const outputPath = options.outputPath ?? env.MODELS_SNAPSHOT_OUTPUT

  let text: string
  let source: SnapshotSource
  let fetchedAt: string | undefined

  if (configuredPath) {
    text = await Bun.file(configuredPath).text()
    source = { type: "path", value: path.resolve(cwd, configuredPath) }
  } else if (configuredUrl) {
    const url = snapshotUrl(configuredUrl)
    try {
      text = await fetchSnapshot(url, env.MODELS_SNAPSHOT_PROXY ?? env.OPENCODE_MODELS_PROXY)
      source = { type: "url", value: url }
      fetchedAt = new Date().toISOString()
    } catch (error) {
      if (strict) throw new Error(`model snapshot fetch failed: ${error instanceof Error ? error.message : String(error)}`)
      warnings.push(`model snapshot fetch failed: ${error instanceof Error ? error.message : String(error)}`)
      const fallback = await readFallback(fallbackPath, cwd)
      text = fallback ?? "{}"
      source = fallback ? { type: "fallback", value: path.resolve(cwd, fallbackPath) } : { type: "empty" }
    }
  } else {
    const fallback = await readFallback(fallbackPath, cwd)
    if (fallback) {
      text = fallback
      warnings.push(`No model snapshot source configured; using ${path.resolve(cwd, fallbackPath)}`)
      source = { type: "fallback", value: path.resolve(cwd, fallbackPath) }
    } else {
      warnings.push("No model snapshot source configured and no fallback snapshot found; using an empty catalog")
      text = "{}"
      source = { type: "empty" }
    }
  }

  const parsed = parseSnapshot(text)
  const hooks = hooksPath ? await readHooks(hooksPath, cwd) : undefined
  const hookSha256 = hooksPath && hooks ? await hashFile(hooksPath, cwd) : undefined
  const appliedHooks = hooks
    ? applyModelHooks(parsed, hooks)
    : { remove: 0, add: 0, rename: 0, patch: 0 }
  const finalText = `${JSON.stringify(parsed, null, 2)}\n`
  const manifest: SnapshotManifest = {
    schemaVersion: 1,
    source,
    ...(configuredUrl ? { requestedSource: snapshotUrl(configuredUrl) } : {}),
    ...(fetchedAt ? { fetchedAt } : {}),
    sha256: sha256(finalText),
    providers: Object.keys(parsed).length,
    models: Object.values(parsed).reduce((total, provider) => total + Object.keys(provider.models ?? {}).length, 0),
    ...(hooksPath
      ? { hookFile: path.resolve(cwd, hooksPath), ...(hookSha256 ? { hookSha256 } : {}), appliedHooks }
      : {}),
    warnings,
  }

  if (outputPath) {
    const target = path.resolve(cwd, outputPath)
    await Bun.write(target, finalText)
    await Bun.write(`${target}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
  }

  if (!options.quiet) {
    for (const warning of warnings) console.warn(warning)
    const hookSummary = hooksPath ? ` hooks=${summarizeHooks(appliedHooks)}` : ""
    console.log(
      `Model snapshot: ${manifest.providers} providers / ${manifest.models} models from ${sourceLabel(source)} sha256=${manifest.sha256.slice(0, 12)}${hookSummary}`,
    )
  }

  return { text: finalText, parsed, manifest }
}

export function applyModelHooks(snapshot: ModelSnapshot, hooks: ModelSnapshotHooks) {
  const counts = { remove: 0, add: 0, rename: 0, patch: 0 }

  for (const hook of hooks.remove ?? []) {
    const provider = requireProvider(snapshot, hook.provider, "remove")
    if (hook.model) {
      requireModel(provider, hook.model, hook.provider, "remove")
      delete provider.models![hook.model]
    } else {
      delete snapshot[hook.provider]
    }
    counts.remove++
  }

  for (const hook of hooks.add ?? []) {
    const info = hook.providerInfo
    snapshot[hook.provider] ??= {
      ...(info ?? {}),
      id: hook.provider,
      name: info?.name ?? hook.provider,
      env: info?.env ?? [],
      models: {},
    }
    const provider = snapshot[hook.provider]
    provider.models ??= {}
    if (provider.models[hook.model.id]) {
      throw new Error(`Model hook add: model already exists: ${hook.provider}/${hook.model.id}`)
    }
    provider.models[hook.model.id] = structuredClone(hook.model)
    counts.add++
  }

  for (const hook of hooks.rename ?? []) {
    const provider = requireProvider(snapshot, hook.provider, "rename")
    const model = requireModel(provider, hook.model, hook.provider, "rename")
    model.name = hook.name
    counts.rename++
  }

  for (const hook of hooks.patch ?? []) {
    const provider = requireProvider(snapshot, hook.provider, "patch")
    const model = requireModel(provider, hook.model, hook.provider, "patch")
    Object.assign(model, structuredClone(hook.patch))
    counts.patch++
  }

  return counts
}

export async function readHooks(file: string, cwd = process.cwd()): Promise<ModelSnapshotHooks> {
  const value = (await Bun.file(path.resolve(cwd, file)).json()) as unknown
  if (!isRecord(value)) throw new Error(`model hooks must be an object: ${file}`)
  for (const key of ["remove", "add", "rename", "patch"]) {
    if (value[key] !== undefined && !Array.isArray(value[key])) {
      throw new Error(`model hooks.${key} must be an array: ${file}`)
    }
  }
  return value as ModelSnapshotHooks
}

function requireProvider(snapshot: ModelSnapshot, providerID: string, action: string) {
  const provider = snapshot[providerID]
  if (!provider) throw new Error(`Model hook ${action}: provider not found: ${providerID}`)
  return provider
}

function requireModel(provider: SnapshotProvider, modelID: string, providerID: string, action: string) {
  const model = provider.models?.[modelID]
  if (!model) throw new Error(`Model hook ${action}: model not found: ${providerID}/${modelID}`)
  return model
}

function parseSnapshot(text: string): ModelSnapshot {
  const value = JSON.parse(text) as unknown
  if (!isRecord(value)) throw new Error("model snapshot must be a JSON object")
  for (const [providerID, provider] of Object.entries(value)) {
    if (!isRecord(provider)) throw new Error(`model snapshot provider must be an object: ${providerID}`)
    if (provider.models !== undefined && !isRecord(provider.models)) {
      throw new Error(`model snapshot provider.models must be an object: ${providerID}`)
    }
  }
  return value as ModelSnapshot
}

async function readFallback(file: string, cwd: string) {
  const filepath = path.resolve(cwd, file)
  if (!(await Bun.file(filepath).exists())) return undefined
  return Bun.file(filepath).text()
}

function snapshotUrl(input: string) {
  return /\.json(?:$|\?)/i.test(input) ? input : `${input.replace(/\/+$/, "")}/api.json`
}

function sourceLabel(source: SnapshotSource) {
  return source.type === "empty" ? "empty" : `${source.type}:${source.value}`
}

async function fetchSnapshot(url: string, proxy?: string) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    ...(proxy ? { proxy } : {}),
  })
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`)
  return response.text()
}

async function hashFile(file: string, cwd: string) {
  const filepath = path.resolve(cwd, file)
  if (!(await Bun.file(filepath).exists())) return undefined
  return sha256(await Bun.file(filepath).text())
}

function sha256(value: string) {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex")
}

function summarizeHooks(counts: { remove: number; add: number; rename: number; patch: number }) {
  return `remove=${counts.remove},add=${counts.add},rename=${counts.rename},patch=${counts.patch}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
