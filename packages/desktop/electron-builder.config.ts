import { execFile } from "node:child_process"
import { existsSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import type { Configuration } from "electron-builder"
import { APP_IDS, LEGACY_APP_IDS, PROTOCOL_SCHEMES, type Channel } from "./src/main/identity"

const execFileAsync = promisify(execFile)
const require = createRequire(import.meta.url)
const packageDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(packageDir, "../..")
const signScript = path.join(rootDir, "script", "sign-windows.ps1")
const webUi = path.join(rootDir, "packages", "app", "dist")
const semanticJar = (() => {
  const dir = path.join(rootDir, "semantic-server", "build-local")
  return [path.join(dir, "semantic-server.next.jar"), path.join(dir, "semantic-server.jar")]
    .filter((file) => existsSync(file))
    .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0]
})()
// 本地 Windows 打包复用已安装的 Electron dist，避免 electron-builder 每次从 GitHub
// 重新下载 ~150MB 的 electron-v<version>-win32-x64.zip。跨平台打包仍由 electron-builder 选择对应平台。
const electronDist = (() => {
  if (process.platform !== "win32") return
  try {
    const dist = path.join(path.dirname(require.resolve("electron")), "dist")
    return existsSync(path.join(dist, "electron.exe")) ? dist : undefined
  } catch {
    return
  }
})()
// The Electron 42 packaging update briefly installed Linux launchers/icons under
// "opencode-desktop". Keep that hidden desktop entry around so existing GNOME/KDE
// pins still resolve after the canonical app id changes to ai.crewstation.desktop.
const legacyDesktopEntry = path.join(packageDir, "resources", "linux", "opencode-desktop.desktop")
const legacyDesktopEntryFpm = `${legacyDesktopEntry}=/usr/share/applications/opencode-desktop.desktop`

const legacyDesktopEntryFor = (channel: Channel) => {
  const appId = LEGACY_APP_IDS[channel]
  const file = path.join(packageDir, "resources", "linux", `${appId}.desktop`)
  return `${file}=/usr/share/applications/${appId}.desktop`
}

const metainfoFpm = (appId: string) =>
  `${path.join(packageDir, "resources", `${appId}.metainfo.xml`)}=/usr/share/metainfo/${appId}.metainfo.xml`

async function signWindows(configuration: { path: string }) {
  if (process.platform !== "win32") return
  if (process.env.GITHUB_ACTIONS !== "true") return

  await execFileAsync(
    "pwsh",
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", signScript, configuration.path],
    { cwd: rootDir },
  )
}

const channel: Channel = (() => {
  const raw = process.env.OPENCODE_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  return "dev"
})()
const getBase = (appId: string, legacyAppId: string): Configuration => ({
  ...(electronDist ? { electronDist } : {}),
  artifactName: "opencode-desktop-${os}-${arch}.${ext}",
  directories: {
    output: "dist",
    buildResources: "resources",
  },
  // Linux launchers are .desktop files, so this is the desktop file name,
  // not just the app id. For prod, app id "ai.crewstation.desktop" becomes
  // "ai.crewstation.desktop.desktop". Keep the executable name on the legacy
  // app id so old /opt/CrewStation launchers keep resolving after upgrades.
  // https://developer.gnome.org/documentation/guidelines/maintainer/integrating.html
  // https://www.electron.build/docs/linux/
  extraMetadata: {
    desktopName: `${appId}.desktop`,
  },
  files: ["out/**/*", "resources/**/*", "!resources/opencode-cli*", "!resources/crewstation-cli*"],
  extraResources: [
    ...(channel === "dev"
      ? [
          {
            from: "resources/",
            to: "",
            filter: ["opencode-cli*", "crewstation-cli*"],
          },
        ]
      : []),
    {
      from: "native/",
      to: "native/",
      filter: ["index.js", "index.d.ts", "build/Release/mac_window.node", "swift-build/**"],
    },
    // LAN 访问优先服务本地 Web UI；打包时放在 resources/web-ui。
    ...(existsSync(path.join(webUi, "index.html")) ? [{ from: webUi, to: "web-ui" }] : []),
    // 语义引擎 jar 随包分发，运行时用用户自装 IDE 的 JBR 启动（不打包 JBR/IDE）。
    ...(existsSync(semanticJar)
      ? [{ from: semanticJar, to: "semantic-server/semantic-server.jar" }]
      : []),
  ],
  mac: {
    category: "public.app-category.developer-tools",
    icon: `resources/icons/icon.icns`,
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: "resources/entitlements.plist",
    entitlementsInherit: "resources/entitlements.plist",
    notarize: true,
    target: ["dmg", "zip"],
  },
  dmg: {
    sign: true,
  },
  protocols: {
    name: "CrewStation",
    schemes: [...PROTOCOL_SCHEMES],
  },
  win: {
    icon: `resources/icons/icon.ico`,
    signtoolOptions: {
      sign: signWindows,
    },
    target: ["nsis"],
    verifyUpdateCodeSignature: false,
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    installerIcon: `resources/icons/icon.ico`,
    installerHeaderIcon: `resources/icons/icon.ico`,
  },
  linux: {
    icon: `resources/icons`,
    category: "Development",
    executableName: legacyAppId,
    desktop: {
      entry: {
        // Match the installed .desktop file and hicolor icon basename so
        // Linux shells can associate the running Electron window with its launcher.
        StartupWMClass: legacyAppId,
      },
    },
    target: ["AppImage", "deb", "rpm"],
  },
})

function getConfig() {
  const appId = APP_IDS[channel]
  const legacyAppId = LEGACY_APP_IDS[channel]
  const base = getBase(appId, legacyAppId)

  switch (channel) {
    case "dev": {
      return {
        ...base,
        appId,
        productName: "CrewStation Dev",
        deb: { fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel)] },
        rpm: { packageName: "opencode-dev", fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel)] },
      }
    }
    case "beta": {
      return {
        ...base,
        appId,
        productName: "CrewStation Beta",
        protocols: { name: "CrewStation Beta", schemes: [...PROTOCOL_SCHEMES] },
        deb: { fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel)] },
        rpm: { packageName: "opencode-beta", fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel)] },
      }
    }
    case "prod": {
      return {
        ...base,
        appId,
        productName: "CrewStation",
        protocols: { name: "CrewStation", schemes: [...PROTOCOL_SCHEMES] },
        deb: { fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel), legacyDesktopEntryFpm] },
        rpm: { packageName: "opencode", fpm: [metainfoFpm(appId), legacyDesktopEntryFor(channel), legacyDesktopEntryFpm] },
      }
    }
  }
}

export default getConfig()
