# Server LAN 访问（维护说明）

目标：LAN 访问由**内嵌 server 自己的 listener 和认证**提供；桌面端只负责内嵌 server 的生命周期与本地 GUI 连接，不再做反向代理。独立 `opencode serve` 使用自己的单一 listener，生命周期由进程管理器负责。

旧方案（桌面 LAN 反向代理、`/__cockpit/projects` 项目注入、桌面项目列表合并）已移除，不要恢复。

## 1. 拓扑

```text
手机/浏览器
  │  http://<LAN-IP>:4096
  ▼
内嵌 server（desktop sidecar，同一份 runtime/service graph）
  ├─ LAN listener（可选，0.0.0.0:4096，用户密码）
  │    ├─ /、静态资源、内嵌 Web UI
  │    ├─ /global/event、/pty/*、全部 API/SSE/WebSocket/PTY
  │    └─ 不注册 /global/listeners 控制接口
  ├─ loopback listener（127.0.0.1:<随机端口>，内部 Bearer token）
  │    ├─ 桌面 GUI 连接
  │    └─ GET /global/listeners、POST/DELETE /global/listeners/lan
  └─ 数据库、session、event、tool 等由两个 listener 共享
```

- 桌面 GUI 只连接 loopback listener，使用桌面生成的内部 token；LAN 密码不能用于 loopback。
- LAN listener 由 server 自己监听、认证并提供 Web UI；桌面不转发 API、SSE 或 WebSocket。
- LAN 与 loopback 共享同一个 service graph；启停 LAN 不会重启 server 或丢失 session。
- LAN 开关、端口和错误通过 loopback 控制接口读取；LAN 端口冲突不会影响 loopback。

独立 server 不经过桌面：

```text
opencode serve --port 4096 --hostname 0.0.0.0
  └─ 单个 listener，使用自身配置的认证，生命周期归进程管理器
```

## 2. Listener 控制 API

以下接口只在**内嵌 server 的 loopback listener**注册，必须带内部 Bearer token：

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/global/listeners` | 返回 `{ loopback, lan }` 状态；每项含 `enabled`、`hostname`、`port`、`url`、`error` |
| `POST` | `/global/listeners/lan` | 启动 LAN listener；body 为 `{ username?, password }`，密码必填 |
| `DELETE` | `/global/listeners/lan` | 停止 LAN listener，保留 loopback 和 session |

- LAN 端口固定 `4096`，绑定 `0.0.0.0`。只有测试/开发使用 `OPENCODE_SERVER_LAN_PORT` 内部覆盖，不是公开配置。
- LAN 启动失败（端口占用、密码缺失等）写入 `lan.error`，loopback 继续服务。
- LAN listener 不暴露上述控制接口；远程客户端只能使用业务 API 和 Web UI。
- 嵌入启动参数未显式给出 LAN 时，server 可读取 `OPENCODE_SERVER_LAN=1`，密码取 `OPENCODE_SERVER_LAN_PASSWORD` 或 `OPENCODE_SERVER_PASSWORD`。

## 3. 文件地图

| 文件 | 职责 |
|---|---|
| `packages/opencode/src/server/server.ts` | `Server.start` 内嵌运行时、`Server.listen` 独立 listener、loopback/LAN profile、共享 service graph |
| `packages/opencode/src/server/listeners.ts` | listener 状态 schema、`startLan` / `stopLan` 控制服务 |
| `packages/opencode/src/server/listener-auth.ts` | 每个 listener 的认证策略：内部 token、LAN 密码、独立 server 配置 |
| `packages/opencode/src/server/routes/instance/httpapi/groups/listeners.ts` | `/global/listeners` 与 `/global/listeners/lan` 的 API 契约 |
| `packages/opencode/src/server/routes/instance/httpapi/handlers/listeners.ts` | listener 控制 handler |
| `packages/opencode/src/server/routes/instance/httpapi/middleware/authorization.ts` | 按 listener 策略校验 token / Basic / access token |
| `packages/opencode/src/server/shared/ui.ts` | 服务内嵌 Web UI；未嵌入时回退 `app.opencode.ai` |
| `packages/opencode/script/web-ui.ts` | 生成嵌入 Web UI 的文件清单 |
| `packages/opencode/script/build-node.ts` | 把 Web UI 构建进 `dist/node/web-ui` |
| `packages/desktop/src/main/lan.ts` | 薄控制器：保存设置，通过 loopback 控制接口开关 LAN |
| `packages/desktop/src/main/lan-settings.ts` | 密码生成与 8–128 位 printable ASCII 校验 |
| `packages/desktop/src/main/listener-status.ts` | 解析 listener 状态、枚举 LAN URL |
| `packages/desktop/src/main/sidecar-protocol.ts` | sidecar start/ready 协议：内部 token + LAN 配置 + listener 状态 |
| `packages/desktop/src/main/server.ts` | 启动 sidecar、等待 ready、健康检查、停止 |
| `packages/desktop/src/main/sidecar.ts` | 调用 `Server.start({ token, lan, cors })` 并回传 loopback URL/token |
| `packages/desktop/src/main/ipc.ts` | `lan-access-get` / `lan-access-set` IPC |
| `packages/desktop/src/preload/index.ts`、`preload/types.ts` | `window.api.lanAccess` 桥接 |
| `packages/desktop/src/renderer/index.tsx`、`packages/app/src/context/platform.tsx` | 注入 `Platform.lanAccess` 类型 |
| `packages/app/src/components/settings-v2/lan-access.tsx` | 设置 > 服务器 > Local Server UI |
| `packages/app/src/context/server.tsx`、`packages/app/src/utils/server.ts` | `ServerConnection` 的 token / basic 认证模式与传输适配 |
| `packages/desktop/electron.vite.config.ts` | 把 `dist/node/web-ui` 复制到 `out/main/chunks/web-ui` |
| `script/build-server.ts` | 独立 server：默认嵌入 Web UI，输出到 `dist-server` |

## 4. 生命周期

1. 桌面 main 生成 32 字节 base64url 内部 token。
2. `createLanAccess.initial()` 读取 `lanAccessEnabled` / `lanAccessPassword`；开启但无密码时自动生成 24 字符密码。
3. sidecar 启动消息携带 `{ token, lan, userDataPath }`；sidecar 调用 `Server.start({ token, lan, cors: ["oc://renderer"] })`。
4. server 先启动随机 loopback，再按配置启动 LAN；ready 消息返回 loopback URL、内部 token 和 listener 状态。
5. 桌面 GUI 用 loopback URL + 内部 token 建立 `ServerConnection`；LAN 控制器 `attach` 同一 loopback 目标用于后续控制。
6. 用户切换开关或保存密码时，桌面通过 loopback 调用 `POST`/`DELETE /global/listeners/lan`；密码用 `safeStorage` 加密后写入 `opencode.settings`。
7. 桌面退出、`killSidecar`、`will-quit` 都会停止 sidecar，从而关闭 loopback 与 LAN；没有 keepalive 或后台服务。
8. 独立 `opencode serve` 由进程管理器负责启停，不依赖桌面或内部 token。

## 5. 认证模型

- **loopback**：只接受内部 Bearer token（`Authorization: Bearer ...` 或 `?access_token=`）。不接受 LAN 密码或 Basic；内部 token 只属于当前进程。
- **LAN**：使用用户配置的用户名（默认 `opencode`）和密码。支持 HTTP Basic、`?auth_token=base64(user:pass)`，以及 `/global/auth/login` 换取的 access token。
- **独立 server**：`serve` 走配置模式；设置 `OPENCODE_SERVER_PASSWORD` 后启用 Basic / token 登录，不设置则是不受保护的端口。
- 两种 listener 的凭证互不授权：loopback token 不能访问 LAN，LAN 密码不能访问 loopback。
- 免认证例外仅限 `OPTIONS`、`/global/auth/login`、`/global/auth/refresh`，以及 `site.webmanifest` 和两个 PWA 图标。
- **没有内置 TLS**。只建议在可信局域网使用；公网请用 Tailscale/WireGuard 或 Caddy/Nginx 反代 + HTTPS。

## 6. 项目与会话一致性

- LAN GUI 使用 server 的项目状态：新浏览器从服务端 `/project` 播种项目列表，会话仍按 `directory` 由 server 加载。
- 桌面端不再向 server 注入本地项目列表；`/__cockpit/projects` 已移除。LAN 只能看到 server 已知的项目。
- 桌面与 LAN 共享同一 session 数据库；LAN 启停不重置 session，也不重新构建 service graph。
- 各客户端自己的 `recentlyClosed` 仍然生效，关闭的项目不会因为 server 列表同步而重新出现。

## 7. Web UI 与构建归属

- Web UI 源在 `packages/app`。`build:desktop` / `build:local` 会构建 `packages/app/dist`，由 `packages/opencode/script/build-node.ts` 嵌入 `packages/opencode/dist/node/web-ui`。
- 桌面构建再把该目录复制到 `packages/desktop/out/main/chunks/web-ui`，由内嵌 server 的 `server/shared/ui.ts` 在 loopback 和 LAN 上提供。
- 独立 `build:server` 复用同一套嵌入逻辑，默认把 Web UI 放进单文件 server；`--no-web` 用于只构建 API server。
- `build:local --no-web` 跳过构建与嵌入；缺失内嵌 UI 时 server 会回退到 `app.opencode.ai`，离线环境不可用。
- `build:desktop` / `build:local --package` 只产出 `win-unpacked`；安装版统一使用 `build:installer` 生成 NSIS 安装器。

## 8. 手动验证

1. 打开 设置 > 服务器 > Local Server，开启开关；空密码会自动生成。
2. 复制密码和 URL（例如 `http://192.168.1.23:4096`）。
3. 浏览器打开 URL，使用用户名 `opencode` + 密码登录。
4. 命令行验证 LAN 密码：

```bash
curl -u opencode:<password> http://<LAN-IP>:4096/global/health
```

5. 验证隔离：同一密码访问 loopback 应 401；内部 token 访问 LAN 应 401。
6. 修改密码并保存，确认旧密码 401、新密码可用。
7. 关闭开关，确认 4096 不再监听；退出桌面，确认 sidecar 与两个 listener 都停止。

## 9. 常见问题

| 现象 | 检查 |
|---|---|
| 没有 URL | 机器没有非 loopback IPv4；或 LAN listener 启动失败，看设置里的 error |
| 手机打不开 | 同一 Wi-Fi？Windows 防火墙是否允许专用网络？路由器是否开 AP 隔离？ |
| 401 | LAN 用户名默认 `opencode`；密码区分大小写；loopback 内部 token 不能用于 LAN |
| 端口冲突 | LAN 固定使用 4096，失败会显示 error；不会静默回退临时端口 |
| 页面能开但接口失败 | 构建是否嵌入 Web UI；`--no-web` 或开发环境可能回退到 `app.opencode.ai`，离线会失败 |
| Web 缺少部分项目 | LAN 使用 server 的 `/project` 列表；桌面本地打开但 server 不知道的目录不会注入 |
| 修改后不生效 | 需要 `bun run build:desktop` 或 `bun run build:local --package`；安装版需要 `bun run build:installer` |

## 10. 维护边界

- listener、认证、静态 Web UI、SSE/WebSocket/PTY 都归 server；不要在桌面重新实现 LAN 代理或项目注入。
- 保持两种凭证隔离：不要让 LAN 密码授权 loopback，也不要让内部 token 授权 LAN。
- 控制接口只挂在 loopback；LAN listener 只提供业务 API 和 UI。
- LAN 启停必须复用同一 runtime，不得重启 service graph 或清空 session。
- 内嵌 Web UI 是打包产物的一部分；修改构建链后至少验证 `packages/opencode/test/server/ui.test.ts`、`listeners.test.ts` 和 desktop 的 `lan.test.ts`、`listener-status.test.ts`、`sidecar-protocol.test.ts`。
- 新增公开静态路径时同步 `server/shared/public-ui.ts`，不要放开整个静态目录。
- 未来可选：二维码、端口选择、只读模式、TLS、状态栏指示。
