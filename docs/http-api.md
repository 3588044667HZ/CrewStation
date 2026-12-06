# HTTP API 与路由

## 1. 边界

当前 app/server 是 V1-only：

- 不使用 `/api`。
- 不使用 `@opencode-ai/client`、`@opencode-ai/protocol`、`sdk-next`。
- 新 endpoint 必须进入现有 `HttpApi` 路由树，并通过生成的 V1 client 或现有 fetch 适配层消费。
- `bun run check:v1-boundary` 会扫描 `packages/app/src`、`packages/session-ui/src`、`packages/opencode/src`。

## 2. 服务端入口

| 文件 | 作用 |
| --- | --- |
| `packages/opencode/src/server/server.ts` | `Server.listen` / `Server.start`，listener 生命周期、loopback/LAN、token |
| `packages/opencode/src/server/routes/instance/httpapi/api.ts` | `RootHttpApi`、`InstanceHttpApi`、`OpenCodeHttpApi` |
| `packages/opencode/src/server/routes/instance/httpapi/server.ts` | runtime layer、路由树、middleware、handler 装配、UI fallback |
| `packages/opencode/src/server/routes/instance/httpapi/groups/*` | endpoint、参数 schema、成功/错误 schema |
| `packages/opencode/src/server/routes/instance/httpapi/handlers/*` | endpoint -> Effect service |
| `packages/opencode/src/server/routes/instance/httpapi/middleware/*` | auth、instance、workspace、错误、压缩、CORS |

## 3. 路由分组

| Group | 根路径 | 主要内容 |
| --- | --- | --- |
| `GlobalApi` | `/global` | health、auth、config、event、dispose、upgrade |
| `ConfigApi` | `/config` | 读取/更新全局与实例配置 |
| `SessionApi` | `/session` | list/status/create/get/update/fork/children/messages/prompt/command/shell/revert/permissions/blackboard/inbox |
| `PermissionApi` | `/permission` | pending list、reply |
| `ProviderApi` | `/provider` | provider/model catalog、auth、连接 |
| `ProjectApi` | `/project` | 项目发现/注册/更新 |
| `ProjectCopyApi` | `/project-copy` | 项目复制 |
| `FileApi` | `/file` | 文件读取/搜索/写入 |
| `McpApi` | `/mcp` | MCP server 列表、工具、启停 |
| `PtyApi` | `/pty` | PTY 创建/输入/输出/关闭 |
| `PtyConnectApi` | `/pty/:id/connect` | WebSocket 升级 + ticket auth |
| `QuestionApi` | `/question` | question ask/reply/reject |
| `ReferenceApi` | `/reference` | 项目引用目录 |
| `SemanticApi` | `/semantic` | status/logs/warmup |
| `SyncApi` | `/sync` | 事件序列同步 |
| `TuiApi` | `/tui` | TUI 控制 |
| `WorkspaceApi` | `/experimental/workspace` | workspace 控制 |
| `EventApi` | `/event` | 实例 SSE |
| `GlobalApi`/`EventApi` | `/global/event` | 全局 SSE |
| `BackupApi` | `/backup` | status/run/snapshots/configure |
| `ControlApi`/`ControlPlaneApi` | `/control`、`/experimental/control-plane` | 控制面 |
| `ListenersApi` | `/global/listeners` | loopback/LAN listener 控制 |

`packages/app/src/utils/server-api.ts` 是旧 V1 endpoint 适配层；部分 `/reference`、`/backup/*` 仍使用原始 fetch。

## 4. middleware 顺序

```text
CORS
  -> Authorization / token auth
  -> workspace routing
  -> instance context
  -> schema error
  -> handler
```

### Auth

- `packages/opencode/src/server/auth.ts`：Basic/Bearer。
- `packages/opencode/src/server/listener-auth.ts`：loopback/LAN policy。
- `packages/server/src/auth.ts`：access/refresh token store。
- `middleware/authorization.ts`：HttpApi 与 router 两层授权。
- 公开路径仅 login/refresh/manifest 等；UI 静态资源可绕过 API auth。

### Workspace routing

- 解析 `directory`、`workspace`、`x-opencode-directory`。
- 远程 workspace 直接代理 HTTP/WS。
- 代理时剥离 `x-opencode-directory`、`x-opencode-workspace`，避免下游误判。
- `middleware/instance-context.ts` 调 `InstanceStore.load({ directory })`，提供 `InstanceRef`/`WorkspaceRef`。

## 5. SSE

| 路径 | 来源 | 过滤 |
| --- | --- | --- |
| `/event` | `EventV2Bridge.listen` | 当前 instance directory/workspace |
| `/global/event` | `GlobalBus` | 全局 |

事件：

- `server.connected`
- 领域事件（`session.*`、`permission.*`、`message.*`、`semantic.indexing` 等）
- `server.heartbeat`
- `server.instance.disposed`

每个订阅者一个无界 Queue，没有背压；慢客户端有内存增长风险。

## 6. 新增 endpoint 的路径

1. 在 `groups/<name>.ts` 声明 `HttpApiGroup`、endpoint、schema、OpenAPI 描述。
2. 在 `handlers/<name>.ts` 绑定 Effect service。
3. 在 `api.ts` 加入 `InstanceHttpApi` 或 `RootHttpApi`。
4. 在 `server.ts` 的 route tree 提供 handler layer。
5. 客户端：
   - 优先使用现有 `ServerApi` / SDK typed client。
   - 只有旧 V1 缺口才在 `utils/server-api.ts` 做适配。
6. 增加 route/handler 测试；更新 `docs/http-api.md`。

## 7. 审查清单

- [ ] 是否使用了 `/api`、V2 client/protocol 或双协议 fallback。
- [ ] 参数/成功/错误 schema 是否严格，未知字段策略是否有意。
- [ ] auth 是否声明在正确的 API 或 router 层。
- [ ] workspace/instance middleware 顺序是否正确。
- [ ] handler 是否只做转换，不承载业务逻辑。
- [ ] SSE 事件是否带正确目录/workspace 过滤。
- [ ] 慢订阅者是否有背压或上限。
- [ ] 生成 SDK 的契约是否与实际 handler 返回一致。
- [ ] 文档和客户端适配层是否同步。
