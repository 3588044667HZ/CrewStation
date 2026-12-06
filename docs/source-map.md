# 源码地图

## 1. 顶层结构

```text
F:\crewstation
├─ packages/                 # monorepo：server、core、UI、desktop、TUI、SDK
├─ script/                   # 构建、部署、数据库迁移、模型快照
├─ semantic-server/          # Java + IntelliJ Platform 语义守护
├─ backup-server/            # Python 备份服务（独立进程，不随 app 启动）
├─ LLM-IDE-SPEC/             # 语义引擎协议与设计约束
├─ specs/                    # 产品/技术身份等设计文档
├─ .crewstation/             # 当前项目的 CrewStation agent 配置、技能、记忆
├─ .opencode/                # 旧项目配置，仅保留作回滚/参考
├─ BUILD.md                  # 构建标记与 Build ID 记录
└─ README.md                 # 产品级说明（部分配置描述已过期）
```

## 2. 包地图

| 包 | 入口/关键文件 | 职责 | 审查优先级 |
| --- | --- | --- | --- |
| `packages/opencode` | `src/index.ts`、`src/cli/cmd/serve.ts`、`src/server/server.ts` | V1 CLI、HTTP server、session runtime、tool、provider、permission、config、MCP、LSP、semantic 客户端 | 最高 |
| `packages/core` | `src/effect/*`、`src/database/*`、`src/session/*`、`src/v1/*`、`src/global.ts` | Effect 服务图、SQLite/Drizzle、事件溯源、持久化 session store、V1 schema、全局路径 | 最高 |
| `packages/schema` | `src/v1/*`、`src/event.ts` | 共享 V1 类型与事件定义（permission、session、config、semantic event） | 高 |
| `packages/llm` | `src/route/*`、`src/protocols/*`、`src/providers/*` | provider 无关的 LLM 协议、路由、native runtime | 高 |
| `packages/app` | `src/entry.tsx`、`src/app.tsx`、`src/pages/*`、`src/context/*` | SolidJS Web UI、路由、server 连接、SSE store、settings、权限 UI | 高 |
| `packages/session-ui` | `src/components/*`、`src/v2/*` | 会话消息、Markdown、diff、Prompt V2 等可复用 UI | 中高 |
| `packages/ui` | `src/*`、`src/context/*`、`src/theme/*` | 设计系统、基础上下文、主题、Markdown 基础能力 | 中 |
| `packages/desktop` | `src/main/index.ts`、`src/main/sidecar.ts`、`src/preload/*`、`src/renderer/*` | Electron 外壳、sidecar server、窗口、LAN、WSL、更新、存储迁移 | 高 |
| `packages/tui` | `src/app.tsx`、`src/context/*`、`src/ui/*` | 终端 UI，独立 store 与渲染 | 中 |
| `packages/server` | `src/auth.ts`、`src/cors.ts`、`src/device.ts` | 服务端认证 token store、CORS、设备信息 | 高 |
| `packages/sdk` | `js/src/*`、`js/src/v2/*` | 从 HttpApi 生成的客户端；根导出与 `/v2` 并存 | 中 |
| `packages/plugin` | `src/*`、`src/v2/*` | 插件 API、Effect/Promise 适配、IPC | 中高 |
| `packages/codemode` | `src/*` | 受限代码执行与 schema 工具 | 中 |
| `packages/httpapi-codegen` | `src/*` | HttpApi -> SDK 代码生成 | 中 |
| `packages/identity`、`packages/enterprise`、`packages/function`、`packages/stats/*`、`packages/console/*`、`packages/slack`、`packages/storybook` | 各自入口 | 外围产品/服务，非主运行时 | 低 |

## 3. 后端地图（`packages/opencode/src`）

### 3.1 启动与路由

| 路径 | 作用 |
| --- | --- |
| `src/index.ts` | yargs CLI 命令注册，设置 `OPENCODE_*` 进程环境 |
| `src/cli/cmd/serve.ts` | headless server 启动；动态导入 `server/server.ts` |
| `src/server/server.ts` | `Server.listen`、`Server.start`、listener 生命周期、loopback/LAN |
| `src/server/routes/instance/httpapi/api.ts` | `RootHttpApi`、`InstanceHttpApi`、`OpenCodeHttpApi` |
| `src/server/routes/instance/httpapi/server.ts` | `runtimeLayer`、路由树、UI fallback、middleware、handler 装配 |
| `src/server/routes/instance/httpapi/groups/*` | endpoint 与 schema 声明 |
| `src/server/routes/instance/httpapi/handlers/*` | endpoint -> Effect 服务绑定 |
| `src/server/routes/instance/httpapi/middleware/*` | 授权、instance 上下文、workspace 路由、错误、压缩 |
| `src/server/auth.ts`、`listener-auth.ts` | Basic/Bearer/token 认证策略 |
| `src/project/instance-store.ts` | 按目录加载/缓存/销毁 `InstanceContext` |
| `src/effect/instance-state.ts` | 目录隔离的 Effect 服务状态 |
| `packages/server/src/auth.ts` | access/refresh token store 与请求 token 解析 |

### 3.2 Session 运行时

| 路径 | 作用 |
| --- | --- |
| `src/session/session.ts` | Session 仓储；创建/更新/删除通过 durable 事件投影 |
| `src/session/prompt.ts` | prompt 接纳、用户消息构造、run loop、shell/command、异步 enqueue |
| `src/session/run-state.ts` | 每个 session 一个 Runner；`ensureRunning`、`requestRun`、cancel |
| `src/effect/runner.ts` | 单 pending 槽的进程内 runner |
| `src/session/processor.ts` | 消费 LLM 流；text/reasoning/tool part、usage、retry、compaction 标记 |
| `src/session/llm.ts` | 会话侧 LLM 编排；AI SDK 与 native runtime 二选一 |
| `src/session/llm/request.ts` | system/messages/tools/params/headers 组装 |
| `src/session/llm/ai-sdk.ts`、`native-request.ts`、`native-runtime.ts` | LLM 事件适配与 native 工具桥 |
| `src/session/compaction.ts` | overflow、tail、summary、prune |
| `src/session/context-budget.ts` | system/section 预算与截断 |
| `src/session/instruction.ts`、`project-memory.ts` | AGENTS.md/CLAUDE.md/CONTEXT.md 与 `.crewstation/memory.md` |
| `src/session/message-v2.ts` | V1 message/part 读取、compaction 过滤、model message 转换 |
| `src/session/tools.ts` | tool catalog、可见工具、deferred/hidden 激活 |
| `src/session/ledger.ts`、`mailbox.ts`、`blackboard.ts`、`peers.ts` | agent teams 会话账本、消息、共享黑板、入站消息注入 |
| `src/session/run-state.ts` + `src/background/job.ts` | 后台 job 与 session runner 协调 |

数据存在两套概念上重叠的表：

- V1：`session` / `message` / `part`，由 `SessionV1.Event.*` 事件投影。
- V2 遗留：`session_message` / `SessionStore`，主要被 permission lineage 和少数 V2 路径使用。

审查消息持久化时先确认走的是哪一套。

### 3.3 Provider / LLM

| 路径 | 作用 |
| --- | --- |
| `src/provider/provider.ts` | 合并 models.dev、config、env、auth、plugin、自定义 loader；选择模型与 SDK |
| `src/provider/transform.ts` | 消息规范化、cache、reasoning variant、provider options、tool schema、max tokens |
| `src/provider/auth.ts` | provider OAuth/API key 流程 |
| `packages/core/src/models-dev.ts` | models.dev 快照、磁盘缓存、远程刷新、revision |
| `packages/core/src/catalog.ts` | V2 形状 Catalog（Core 插件/location services 使用） |
| `packages/llm/src/route/client.ts` | `LLMClient.prepare/stream/generate` |
| `packages/llm/src/schema/events.ts` | `LLMEvent`、`Usage`、`PreparedRequest` |

V1 runtime 主要消费 `core/models-dev` + `src/provider/provider.ts`；`core/catalog.ts` 是另一套 V2 形状，不要混用。

### 3.4 权限

| 路径 | 作用 |
| --- | --- |
| `src/permission/index.ts` | 规则评估、pending Deferred、`auto_approve`、超时、pending 重评估 |
| `packages/core/src/v1/config/config.ts` | `auto_approve`、`permission` 配置 schema |
| `packages/schema/src/v1/permission.ts` | Request/Rule/Reply 与 `permission.asked/replied/auto_approved/policy_updated` 事件 |
| `src/server/routes/instance/httpapi/groups/permission.ts` | permission HTTP API |
| `src/server/routes/instance/httpapi/handlers/permission.ts` | 回复/列表绑定 |

关键顺序：

1. 显式 `deny` 立即失败。
2. session 级 `always` 批准优先于 agent ruleset。
3. 仍为 `ask` 时读取全局 `auto_approve`，scope 优先级 session -> directory -> global。
4. 未命中则挂起并发布 `permission.asked`，默认 10 分钟超时。
5. 全局配置变更发布 `permission.policy_updated`，服务重新评估 pending。

### 3.5 Tool 与扩展

| 路径 | 作用 |
| --- | --- |
| `src/tool/registry.ts` | 内建 tool、plugin tool、pack、MCP tool 的注册与过滤 |
| `src/tool/tool.ts` | `Tool.define`、exposure（direct/deferred/hidden）、参数解码、截断 |
| `src/tool/*.ts` | read/write/edit/glob/grep/shell/task/skill/question/todo 等 |
| `src/tool/read-view.ts`、`blast-radius.ts`、`project-map.ts`、`edit-batch.ts`、`edit-transaction.ts`、`verify-test.ts` | 语义工具 |
| `src/tool/dispatch.ts`、`team.ts`、`agent-send.ts`、`agent-inbox.ts`、`blackboard.ts`、`context.ts` | agent teams |
| `src/mcp/*` | MCP server、工具目录、认证 |
| `src/skill/*` | skill 发现与加载 |
| `src/plugin/*` | 插件加载、provider 插件、TUI 插件 |
| `src/pack/*` | pack 与 pack 工具 |

工具可见性契约：

- `ToolRegistry.tools()` 只返回 visible。
- `SessionTools.resolve` 额外包含 non-visible 以支持执行/激活。
- `fallback_option_direct` 激活 deferred 工具。
- 新动态工具必须进入某个 active 列表，否则可能在请求前被过滤。

### 3.6 配置

| 路径 | 作用 |
| --- | --- |
| `src/config/config.ts` | V1 配置加载/合并/写入、global/instance 两级 |
| `src/config/paths.ts` | 项目 `crewstation.json(c)` 与 `.crewstation` 发现 |
| `src/config/parse.ts` | JSONC 与 schema 解码 |
| `src/config/v2-compat.ts` | V2 形状兼容降级 |
| `packages/core/src/identity.ts` | `CREWSTATION_*` 优先、`OPENCODE_*` 回退；配置文件名常量 |
| `packages/core/src/global.ts` | data/cache/config/state/tmp/bin/log/repos 路径 |

## 4. Core 地图（`packages/core/src`）

| 区域 | 关键文件 | 作用 |
| --- | --- | --- |
| Effect 服务图 | `effect/layer-node.ts`、`effect/app-node.ts`、`effect/app-node-builder.ts` | 类型化依赖 DAG、global/location tag、hoist/compile |
| Location | `location.ts`、`location-services.ts`、`location-service-map.ts` | 每个目录一套服务图 |
| 数据库 | `database/database.ts`、`migration.ts`、`schema.sql.ts` | Drizzle SQLite、pragma、migration、DB 文件名 |
| 事件 | `event.ts` | durable event 表、aggregate sequence、projector 事务、GlobalBus |
| V1 session | `v1/session.ts`、`v1/permission.ts`、`v1/config/*` | V1 类型与事件 |
| V2 session | `session/store.ts`、`history.ts`、`input.ts`、`projector.ts`、`message-updater.ts` | V2 形状的 session store/projector；V1 runtime 只部分使用 |
| Catalog | `models-dev.ts`、`catalog.ts`、`provider.ts`、`model.ts` | 模型目录与 V2 Catalog |
| 备份 | `backup/*` | 备份源、调度、设置 |
| PTY | `pty/*` | 进程/终端 |
| MCP/skill/project | `mcp/*`、`skill/*`、`project/*` | 共享服务 |

## 5. Web / Desktop / TUI 地图

### 5.1 Web（`packages/app`）

| 路径 | 作用 |
| --- | --- |
| `src/entry.tsx` | 浏览器入口；解析 shell server、token、locale |
| `src/app.tsx` | Provider 栈、路由、布局、会话/Agent Teams 页面 |
| `src/context/server.tsx`、`server-sdk.tsx`、`server-sync.tsx` | server 连接、SSE、全局/directory store |
| `src/context/permission.tsx` | 权限策略同步与手动回复 |
| `src/context/semantic.tsx` | 语义索引状态、事件消费 |
| `src/pages/session/*` | 会话页、timeline、composer、review |
| `src/pages/agent-teams.tsx` | Agent Teams 独立窗口页面 |
| `src/components/*` | 设置、provider、模型、终端、文件树、状态条 |
| `src/utils/server.ts`、`server-api.ts` | HTTP header/auth、旧 V1 endpoint 适配 |

### 5.2 共享 UI

- `packages/session-ui`：会话/消息/Markdown/diff/Prompt V2，不建立 server 连接。
- `packages/ui`：按钮、Dialog、主题、基础 i18n、Markdown 基础、图标。
- `packages/app` 把 server 数据与读图能力注入给 `session-ui`。

### 5.3 Desktop（`packages/desktop`）

| 路径 | 作用 |
| --- | --- |
| `src/main/index.ts` | Electron 生命周期、身份、窗口、sidecar、LAN、WSL、更新 |
| `src/main/server.ts` | `utilityProcess.fork` sidecar；等待 ready + health |
| `src/main/sidecar.ts` | 动态导入 `virtual:opencode-server`，调用 `Server.start` |
| `src/main/windows.ts` | 窗口/协议/安全选项 |
| `src/main/lan.ts` | LAN 密码、safeStorage、loopback 控制接口 |
| `src/main/wsl/*` | WSL sidecar 与连接 |
| `src/main/legacy-user-data.ts`、`migrate.ts`、`store.ts` | 旧数据/store 迁移 |
| `src/preload/index.ts` | `window.api` 边界 |
| `src/renderer/index.tsx` | 复用 `AppInterface`，MemoryRouter，sidecar token |

### 5.4 TUI（`packages/tui`）

- `src/index.tsx` 导出 `run`；`src/app.tsx` 是根。
- `src/context/sdk.tsx`：默认 SDK client + SSE。
- `src/context/sync.tsx`：TUI 自己的 session/message/permission/todo store。
- `src/context/permission.tsx`：TUI 的 `auto | normal` 权限模式。
- 默认通过 `packages/opencode/src/cli/cmd/tui.ts` 的 worker + in-process HTTP 运行；`--port/--hostname` 时启动真实 server。

## 6. 语义引擎地图

### 6.1 Java 守护（`semantic-server`）

| 路径 | 作用 |
| --- | --- |
| `src/main/java/opencode/semantic/Launcher.java` | 可执行 jar 入口；IDE 发现、sandbox、拉平台 |
| `SemanticServerStarter.java` | IntelliJ appStarter 入口 |
| `JsonRpcServer.java` | TCP JSON-RPC、hello、subscribe、locator、idle timeout |
| `IndexMonitor.java` | DumbService 轮询与 `notifications/indexing` |
| `ProjectMapService.java` | 项目地图缓存、异步全量/依赖重建 |
| `ReadViewService.java` | 文件视图、diagnostics、definition anchor、coverage |
| `BlastRadiusService.java` | 定义/调用者/被调用者/入口/测试/风险 |
| `EditBatchService.java`、`EditTransactionService.java`、`WriteGate.java` | 批量/事务编辑、journal、启动恢复 |
| `VerifyTestService.java` | 测试命令、超时、输出截断 |
| `JavaSupport.java`、`PythonSupport.java`、`JavaScriptSupport.java` | 语言能力探测 |
| `src/main/resources/META-INF/plugin.xml` | appStarter 与最小依赖 |

### 6.2 TS 客户端（`packages/opencode/src/semantic`）

| 路径 | 作用 |
| --- | --- |
| `ide.ts` | IDE 发现与 JBR 启动计划 |
| `manager.ts` | 每目录状态机、惰性 spawn、超时、失败冷却、日志 |
| `client.ts` | JSON-RPC 客户端与请求编码 |
| `protocol.ts` | 请求/响应 schema、错误与常量 |
| `transport.ts` | loopback TCP + NDJSON |
| `render.ts` | read_view/blast_radius/project_map 的模型文本渲染 |

### 6.3 语义工具

- `tool/read-view.ts`：默认暴露的只读语义视图。
- `tool/blast-radius.ts`：符号影响面。
- `tool/project-map.ts`：项目结构/依赖/热文件。
- `tool/edit-batch.ts`、`edit-transaction.ts`：事务编辑。
- `tool/verify-test.ts`：测试验证。
- `semantic.tools` 配置决定哪些工具可见。

## 7. 构建/部署地图

| 脚本 | 作用 |
| --- | --- |
| `script/build-local.ts` | 本地全量：Web UI、semantic jar、server bundle、desktop GUI；`--package` 额外构建 standalone CLI、写 `.build.json`、打 `win-unpacked` |
| `script/build-desktop.ts` | `backend` / `frontend` / `desk` / `all` / `installer` 分层构建，校验 Build ID 与产物新鲜度 |
| `script/build-server.ts` | standalone server 二进制；嵌入 Web UI；复制 Windows 启动脚本 |
| `script/build-semantic.ts` | 调用 `semantic-server/script/build-local.sh` |
| `script/migrate-db.ts` | SQLite `VACUUM INTO` 迁移，旧库只读 |
| `script/deploy-headless.ts` | SSH 上传、远端构建、重启、健康检查、回滚 |
| `script/check-v1-boundary.ts` | 扫描 app/session-ui/opencode，禁止 raw V2/`/api` 引用 |
| `script/generate.ts` | 生成 legacy SDK、OpenAPI、模型快照 |

产物：

- `packages/opencode/dist/node/node.js`：嵌入式 server bundle。
- `packages/desktop/out/`：Electron main/preload/renderer。
- `packages/desktop/dist/win-unpacked/`：Windows 解包产物。
- `packages/opencode/dist-server/`：standalone headless server。
- `semantic-server/build-local/semantic-server.jar`：语义守护。
- `packages/desktop/resources/*-cli.exe`：桌面 sidecar 的 standalone CLI 资源。

## 8. 常见审查路径

### 改 HTTP/API

`groups/*` -> `handlers/*` -> `session/*` 或对应服务 -> `server.ts` middleware -> 客户端 `utils/server-api.ts` / SDK。

### 改 session/工具/上下文

`session/prompt.ts` -> `session/processor.ts` -> `session/llm.ts` -> `tool/registry.ts` -> `session/tools.ts` -> `packages/core` 持久化。

### 改权限

`permission/index.ts` -> `core/v1/config/config.ts` -> `schema/v1/permission.ts` -> `app/context/permission.tsx`、`tui/context/permission.tsx`。

### 改配置/数据库

`core/identity.ts`、`core/global.ts` -> `opencode/config/config.ts`、`paths.ts` -> `core/database/database.ts` -> migration/build 脚本。

### 改桌面

`desktop/src/main/index.ts` -> `server.ts` / `sidecar.ts` -> `renderer/index.tsx` -> `packages/app` 的 `AppInterface`。

## 9. 深入阅读

- HTTP API 与路由：[http-api.md](http-api.md)
- Session 与事件溯源：[session-and-events.md](session-and-events.md)
- Agent Teams：[agent-teams.md](agent-teams.md)
- Tool 与权限：[tools-and-permissions.md](tools-and-permissions.md)
- 客户端与桌面端：[clients-and-desktop.md](clients-and-desktop.md)
- 语义引擎：[semantic-engine.md](semantic-engine.md)
- 配置与存储：[configuration-and-storage.md](configuration-and-storage.md)
- 构建与测试：[build-and-testing.md](build-and-testing.md)
- 审查清单：[review-guide.md](review-guide.md)
