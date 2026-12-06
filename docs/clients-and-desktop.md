# 客户端、桌面端与 TUI

## 1. 包边界

| 包 | 入口 | 角色 |
| --- | --- | --- |
| `packages/app` | `src/entry.tsx`、`src/app.tsx` | SolidJS Web UI：路由、server 连接、全局 store、设置、权限、Agent Teams |
| `packages/session-ui` | `src/components/*`、`src/v2/*` | 会话/消息/Markdown/diff/Prompt V2；不建立 server 连接 |
| `packages/ui` | `src/*`、`src/context/*`、`src/theme/*` | 设计系统、主题、基础 i18n、Dialog/File/Markdown 基础 |
| `packages/desktop` | `src/main/index.ts`、`src/preload/*`、`src/renderer/*` | Electron 外壳、sidecar、窗口、LAN、WSL、更新、存储迁移 |
| `packages/tui` | `src/app.tsx`、`src/context/*` | 终端 UI，独立 store/渲染 |

共享边界：

- `ui` 不依赖 SDK。
- `session-ui` 依赖 SDK/core/ui，但不建连接。
- `app` 把 server 数据和读图能力注入给 `session-ui`。
- `desktop` 复用 `app` 的 `AppInterface`。
- `tui` 只共享 SDK/core/UI 资源，不共享 app/session-ui 页面。

## 2. Web 入口

`packages/app/src/entry.tsx`：

- 解析 `?server=`、`?auth_token=`（Basic）、`?access_token=`（Bearer）。
- shell server 写入 localStorage/sessionStorage。
- 认证参数启动后从地址栏移除。
- `AppInterface` 的 `disableHealthCheck` 用于 Web 入口。

`packages/app/src/app.tsx`：

- `/`：NewHome / LegacyHome。
- `/:dir/session/:id?`：旧目录会话路由。
- `/new-session`：Draft 路由。
- `/server/:serverKey/session/:id`：指定 server 的会话。
- `/server/:serverKey/agent-teams/:id`：Agent Teams 独立页面。

路由以 server key / directory 重新挂载作用域，故意不以 session ID 挂载。

## 3. Provider 栈

`AppBaseProviders`：

```text
MetaProvider
  -> ThemeProvider
  -> LanguageProvider
  -> UiI18nBridge
  -> ErrorBoundary
  -> QueryProvider
  -> WslServersProvider
  -> DialogProvider
  -> FileComponentProvider
```

`AppInterface`：

```text
ServerProvider
  -> GlobalProvider
  -> SettingsProvider
  -> ConnectionGate
  -> TabsProvider
  -> PermissionProvider
  -> NotificationProvider
  -> Router
  -> CommandProvider / HighlightsProvider
  -> ServerSDKProvider / ServerSyncProvider
  -> LayoutProvider / ModelsProvider
```

会话页额外：

```text
TerminalProvider
  -> FileProvider
  -> PromptProvider
  -> CommentsProvider
  -> SemanticProvider
```

## 4. 客户端数据流

```text
Solid UI
  -> sdk().client / sdk().api
  -> HTTP + Authorization + x-opencode-directory
  -> server

SSE /global/event
  -> server-sdk 合并/批处理
  -> server-sync 写入 Solid store

PTY WebSocket /pty/:id/connect
  -> terminal.tsx
```

关键文件：

| 文件 | 作用 |
| --- | --- |
| `src/utils/server.ts` | `createServerRequest`、auth headers、SDK 构造 |
| `src/utils/server-api.ts` | 旧 V1 endpoint 适配 |
| `src/context/server-sdk.tsx` | 每个 server 一条 SSE，16ms 批处理，页面隐藏暂停 |
| `src/context/server-sync.tsx` | bootstrap、事件应用、状态兜底轮询 |
| `src/context/server-session.ts` | session/message/part 合并、分页、乐观更新 |
| `src/context/permission.tsx` | 权限策略同步与手动回复 |
| `src/context/semantic.tsx` | 语义索引/地图状态 |
| `src/components/terminal.tsx` | PTY ticket + WebSocket |

### 认证

- Bearer：`Authorization: Bearer ...`
- Basic：`Authorization: Basic ...`
- PTY：先 `pty.connectToken()` 拿 ticket，再打开 WebSocket；旧 server 回退 token query。

### SSE

- 每个 server key 一条 `/global/event`。
- 事件按 16ms 窗口 flush；`message.part.delta`、`lsp.updated` 合并。
- 页面隐藏时停止，可见时恢复；30 秒无事件主动重连。
- 前台每 10 秒 refetch `/session/status` 作为兜底。

## 5. Desktop

### 启动

`packages/desktop/src/main/index.ts`：

1. 设置 Electron app identity/userData。
2. 迁移旧数据。
3. 生成 32 字节随机 token。
4. `spawnLocalServer()` 启动 sidecar。
5. 等待 health，向 renderer 暴露 `await-initialization`。
6. 初始化窗口、菜单、LAN、WSL、updater。

### Sidecar

`src/main/server.ts`：

- `utilityProcess.fork(out/main/sidecar.js)`。
- 发送 `{ type: "start", token, lan, userDataPath }`。
- 等待 `ready` 消息和 health check。
- 停止时发 `{ type: "stop" }`，超时后 kill。

`src/main/sidecar.ts`：

- 动态导入 `virtual:opencode-server`（映射到 `packages/opencode/dist/node/node.js`）。
- 调用 `Server.start({ token, lan, cors: ["oc://renderer"] })`。
- 设置系统证书、环境代理、loopback NO_PROXY。

### Renderer

`src/renderer/index.tsx`：

- 不经过 `app/src/entry.tsx`，直接复用 `AppInterface`。
- 使用 `MemoryRouter`。
- 从 `window.api.awaitInitialization()` 获取 sidecar URL/token。
- Platform 存储、DraftStore、文件选择、剪贴板、更新器都经 `window.api`。

### 安全边界

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- preload 只暴露 `window.api`

## 6. LAN 与 WSL

### LAN

- 密码优先 `safeStorage` 加密；失败退化为 `plain:`。
- LAN 状态包含明文 password 返回 renderer。
- 通过 loopback `/global/listeners/lan` 开关。
- server 端 LAN listener 使用独立 Basic password，绑定 `0.0.0.0`。
- 远程访问应优先 Tailscale/HTTPS，禁止公网裸奔。

### WSL

- 仅 Windows 初始化，后台启动。
- sidecar 在 WSL 内启动：分配 Windows loopback 端口、随机 UUID 密码、过滤 `/mnt/*` PATH、`serve --hostname 0.0.0.0`。
- 只查找 `$HOME/.opencode/bin/opencode`。
- 安装使用官方脚本并校验版本等于 app version。
- Renderer 只把 `runtime.kind === "ready"` 的实例加入连接列表。

## 7. Updater

- `electron-updater` channel `latest`，可降级，自动下载关闭。
- 本地构建 `UPDATER_ENABLED = false`。
- Renderer 仍订阅 updater state 并暴露安装动作。
- 独立维护版不应依赖官方更新源；审查更新相关代码时确认没有重新引入官方升级。

## 8. TUI

- `packages/tui/src/index.tsx` 导出 `run`；`src/app.tsx` 是根。
- 默认通过 `packages/opencode/src/cli/cmd/tui.ts` 的 worker + in-process HTTP 运行。
- `--port/--hostname` 时启动真实 server，TUI 走真实 URL + auth。
- `opencode attach <url>` 直接连远程 URL。
- TUI 有自己的 session/message/permission store。
- TUI 权限模式 `auto | normal`；auto 模式会自动回复 `once`，与 Web 的 server-owned auto_approve 不是同一机制。

## 9. 审查清单

- [ ] 是否在 UI 代码硬编码用户可见英文；是否使用 i18n key。
- [ ] server key/directory 作用域是否正确，是否跨 session 泄漏。
- [ ] auth/token 是否只存在内存或受保护存储，是否进入日志/URL 历史。
- [ ] SSE 是否在页面隐藏时暂停，重连是否正确。
- [ ] 权限 UI 是否只同步策略/手动回复，不绕过 server 决策。
- [ ] Desktop sidecar 是否只在 loopback 暴露，token 是否随机。
- [ ] LAN 密码是否 safeStorage，若退化 plain 是否有提示。
- [ ] WSL 是否只连 ready 实例，安装版本是否匹配。
- [ ] updater 是否被禁用或指向独立维护源。
- [ ] TUI auto 权限模式是否与全局 auto_approve 冲突。
