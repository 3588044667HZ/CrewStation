import Store from "electron-store"
import electron from "electron"
import { rmSync } from "node:fs"
import { join } from "node:path"

import { SETTINGS_STORE } from "./store-keys"
import { deleteStoreFileIfEmpty } from "./store-cleanup"
import { resolveStoreCwd } from "./legacy-user-data"

const cache = new Map<string, Store>()
const directories = new Map<string, string>()

// We cannot instantiate the electron-store at module load time because
// module import hoisting causes this to run before app.setPath("userData", ...)
// in index.ts has executed, which would result in files being written to the default directory
// (e.g. bad: %APPDATA%\@crewstation\desktop\opencode.settings vs good: %APPDATA%\ai.crewstation.desktop.dev\opencode.settings).
//
// Store file names stay on the legacy `opencode.*` names. When a file has not
// been copied yet, resolveStoreCwd migrates it from the legacy appId userData
// directory, or falls back to reading/writing the legacy directory if the copy
// is unsafe.
function storeCwd(name: string) {
  const cached = directories.get(name)
  if (cached) return cached
  const cwd = resolveStoreCwd(electron.app.getPath("userData"), name)
  directories.set(name, cwd)
  return cwd
}

export function getStore(name = SETTINGS_STORE) {
  const cached = cache.get(name)
  if (cached) return cached
  const next = new Store({
    name,
    cwd: storeCwd(name),
    fileExtension: "",
    accessPropertiesByDotNotation: false,
  })
  cache.set(name, next)
  return next
}

export async function removeStoreFileIfEmpty(name: string) {
  if (await deleteStoreFileIfEmpty(storeCwd(name), name)) cache.delete(name)
}

export function removeStoreFile(name: string) {
  rmSync(join(storeCwd(name), name), { force: true })
  cache.delete(name)
}