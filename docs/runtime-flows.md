# 运行时关键链路

本文按“请求从哪里来、经过哪些层、状态落到哪里”描述当前 V1 运行时。文件路径省略 `packages/opencode/src/` 前缀时，默认指该目录。

## 1. 启动方式

| 形态 | 入口 | 关键行为 |
| --- | --- | --- |
| CLI server | `index.ts` -> `cli/cmd/serve.ts` | yargs 解析，`Server.listen`，默认不创建 ambient project instance |
| Desktop | `packages/desktop/src/main/index.ts` | Electron 启动，`utilityProcess.fork(sidecar.js)` |
| Desktop sidecar | `packages/desktop/src/main/sidecar.ts` | 动态导入 `virtual:opencode-server`，调用 `Server.start({ token, lan })` |
| Web UI | `packages/app/src/entry.tsx` | 浏览器连接已有 server；不启动 server |
| TUI | `packages/tui/src/app.tsx` | worker 内用 `Server.Default().app.fetch` 提供 in-process HTTP；可选真实端口 |

`Server.listen` / `Server.start` 都会构建 `HttpApiApp.runtimeLayer`，然后按 listener 构建路由、认证与 HTTP server。

## 2. HTTP 请求 -> 实例 -> handler

```text
HTTP request
  -> CORS
  -> auth（router / HttpApi Authorization）
  -> workspace routing（directory/workspace/session）
  -> instance context（InstanceStore.load）
  -> schema/error middleware
  -> group handler
  -> Effect service
```

关键点：

- `server/routes/instance/httpapi/server.ts` 的 `createRouteTree` 组合 Root、Event、PtyConnect、Instance 路由和 UI catch-all。
- `middleware/workspace-routing.ts` 解析 `directory`、`workspace`、`x-opencode-directory`；远程 workspace 走 HTTP/WS 代理。
- `middleware/instance-context.ts` 按目录加载 `InstanceContext`，后续服务通过 `InstanceState` 隔离。
- 路由 handler 在 `handlers/*`，只做参数/错误转换和 service 调用。

## 3. Session prompt -> run loop -> LLM

### 3.1 接纳 prompt

1. `SessionPrompt.prompt` 读取 session，清理 revert 状态。
2. `createUserMessage` 解析 agent/model/variant/parts；文件、MCP resource、图片在这里预处理。
3. 消息通过 `Session.Service` 写入 V1 durable 事件，`SessionProjector` 投影到 `message` / `part` 表。
4. `loop` 调用 `SessionRunState.ensureRunning`；session 忙时同步 prompt 等待，异步 prompt 走 `requestRun`。

### 3.2 单轮 run

```text
SessionPrompt.runLoop
  -> MessageV2.filterCompactedEffect      # 读取并重排 V1 历史
  -> SessionReminders / Peers / Ledger    # 注入合成上下文
  -> resolve agent/model
  -> SessionTools.resolve                 # tool catalog + 可见性/权限
  -> ContextBudget.assembleSections       # instruction/skills/mcp/team/environment
  -> SessionProcessor.create/process
  -> LLM.stream
  -> tool calls / text / reasoning / usage
```

### 3.3 LLM 调用

`session/llm.ts` 的 `LLM.run`：

1. 并行取 provider 模型、config、provider SDK、auth。
2. `session/llm/request.ts` 组装 system、messages、tools、params、headers。
3. `experimentalNativeLlm` 且模型支持时走 native runtime；否则走 AI SDK `streamText`。
4. `SessionProcessor` 消费 `LLMEvent`，写 text/reasoning/tool part，累计 usage/cost，标记 overflow/compaction。
5. 工具执行时 `ctx.ask` 进入 permission。

### 3.4 退出与 compaction

- `finish` 不是 `tool-calls` / `unknown`、没有未完成工具调用、parent 匹配时退出 loop。
- 溢出时 `SessionCompaction.create` 插入 compaction user message；下一轮 `process` 生成 summary。
- `MessageV2.filterCompacted` 把历史投影为 `[compaction, summary, retained-tail, ...]`。
- run 结束后异步 `prune` 旧 tool output。

### 3.5 并发边界

`SessionRunState` 每个 session 一个 `Runner`：

- `ensureRunning`：当前 run 忙时等待。
- `requestRun`：只保留一个 pending 槽；第三次请求可能不会立即调度。
- `cancel`：先取消 background job，再取消 runner。

审查 agent teams、`agent_send`、dispatch 并发时，先确认这里的行为。

## 4. 事件与 SSE

```text
Service.publish
  -> EventV2Bridge（附加 directory/workspace/project）
  -> core/event.ts（durable 事件在 SQLite 事务中跑 projector）
  -> PubSub / GlobalBus
  -> /event 或 /global/event SSE
  -> app server-sdk/server-sync store
```

- `SessionV1.Event.*` 是 session 持久化主路径。
- `/event` 按当前实例 directory/workspace 过滤，发送 `server.connected`、事件、heartbeat、`server.instance.disposed`。
- `/global/event` 直接订阅 GlobalBus。
- 每个 SSE 订阅者使用无界队列，无背压；慢客户端有内存增长风险。

## 5. 权限链路

```text
tool ctx.ask
  -> Permission.ask
  -> evaluate(permission, pattern, sessionApproved, agentRuleset)
  -> deny: 立即失败
  -> all allow: 通过
  -> auto_approve(global/directory/session): 通过 + permission.auto_approved
  -> 否则挂起 + permission.asked
  -> UI/TUI 回复 / 超时
```

- `always` 批准写入 session 级 approved，不覆盖显式 deny。
- 默认超时 10 分钟，`OPENCODE_PERMISSION_TIMEOUT` 可覆盖。
- 全局配置只改 `auto_approve` 时，`/global/config` 发布 `permission.policy_updated`，服务重新评估 pending。
- pending 是进程内状态；instance dispose 会 reject 所有 pending。
- auto_approve 只处理“会 ask”的请求，不绕过 deny。

## 6. Provider / catalog

```text
ModelsDev snapshot/cache/remote
  + config.provider/models
  + env/auth/plugin loaders
  -> Provider.InstanceState
  -> Provider.getLanguage
  -> ProviderTransform
  -> LLM request
```

- `core/models-dev.ts` 支持配置 snapshot、磁盘缓存、build-time `OPENCODE_MODELS_DEV`、远程刷新。
- 运行期 catalog 刷新会递增 revision；provider 状态按 revision 重建。
- 连接 provider 不应把 catalog 模型 materialize 到配置文件；显式 clone 才复制完整模型。
- V1 `provider.ts` 不消费 `core/catalog.ts` 的 V2 Catalog。

## 7. Agent Teams

```text
Lead session
  -> dispatch(tasks/team, mode, concurrency, budget)
  -> createSubagentSession（独立 context）
  -> BackgroundJob（id = 子 session ID）
  -> 并发 Semaphore / token budget
  -> 子 session prompt/run
  -> join 聚合 或 background 完成通知
```

关键模块：

| 模块 | 作用 |
| --- | --- |
| `tool/dispatch.ts` | 花名册/即席成员、并发、预算、join/background、完成通知、watchdog |
| `tool/team.ts` | 后代 status/stop，权限检查，输出截断 |
| `tool/agent-send.ts` | 会话树内消息投递，hop/体积/速率限制 |
| `tool/agent-inbox.ts` | mailbox 审计读取 |
| `tool/context.ts` | 当前/后代 session context 使用率 |
| `session/mailbox.ts` | `agent_message` 表、queued/delivered、事件 |
| `session/blackboard.ts` | 树内 KV、CAS、限额、事件 |
| `session/peers.ts` | 空闲会话下次 run 前注入 queued peer message |
| `background/job.ts` + `effect/runner.ts` | 进程内 job/取消/等待 |
| `app/pages/agent-teams.tsx`、`components/agent-teams-panels.tsx` | Team/Blackboard/Inbox 面板与轮询 |

注意：

- `dispatch` 只在 `experimental.agent_teams` 开启时注册。
- 子代理默认不能再次 dispatch；需要显式 agent 配置放开。
- `autonomy` 外部目录会在派发前校验高风险路径和 deny 规则。
- completion/watchdog 注入父会话有 2KB/512B 上限。
- `team stop` 必须位于调用者会话树内。

## 8. 语义引擎生命周期

```text
Semantic.Service（每 directory 一个状态）
  -> 首个语义请求 ensureDaemon
  -> Ide.resolveLaunch（无显式 command 时）
  -> spawn launcher/jar
  -> waitForClient + hello
  -> IndexMonitor: starting/indexing/ready
  -> dispatch RPC（read_view/blast_radius/project_map/...）
  -> idle timeout / instance dispose -> shutdown 或断开
```

关键事实：

- `Semantic.init/status` 只物化状态，不启动守护；首个语义请求才惰性拉起。
- `IndexMonitor` 用 `DumbService.isDumb` 近似索引状态；连续约 5 秒 smart 就标记 `ready`。
- `ProjectMapService` 是独立的懒缓存：第一次 `project_map` 请求才触发全量构建。
- 全量构建在后台线程执行；构建中立即返回 `{ building: true, progress }`。
- 当前进度点只有 `0.1` 和 `0.9` 两个阶段，扫描/入口/依赖阶段可能长时间停在 10%。

本机日志对应的实际行为：

- `09:13:55` semantic engine ready。
- `09:14:08` 首次 `project_map` 请求触发 cache miss。
- `09:15:39` project_map build done，耗时约 91.8s，706 modules / 6662 files。
- 构建期间工具返回 `project_map building 10%`；完成后同一请求返回完整地图。

因此“UI 显示 index 完成”与“project_map 还在 building”并不矛盾：前者是 IntelliJ 索引就绪，后者是项目地图缓存首次构建。

当前实现已把 project map 构建映射到现有 `phase`：`project_map` 或 `project_map:<stage>`，并随 `semantic.indexing` 发布；UI warmup bar 会重新显示 “Building project map... N%”。`project_map` 工具在 building 时最多等待 120 秒，每 2 秒轮询一次。详见 [semantic-engine.md](semantic-engine.md)。

## 9. 配置加载链路

```text
Global config
  -> OPENCODE_CONFIG
  -> project crewstation.json(c)，向上直到 worktree，最近者最后合并
  -> .crewstation 目录
  -> OPENCODE_CONFIG_CONTENT
  -> account remote config
  -> managed config / macOS managed prefs
```

- 全局根固定为 `~/.config/crewstation`。
- 项目文件只认 `crewstation.json` / `crewstation.jsonc`，目录只认 `.crewstation`。
- 不再读取旧 `opencode.json(c)` / `.opencode`。
- 目录合并顺序存在问题：当前实现没有反转目录列表，祖先或 `~/.crewstation` 可能覆盖更近的项目目录；详见配置文档。

## 10. 数据库写入链路

```text
Session.Service.create/update/remove
  -> publish SessionV1.Event.*
  -> SessionProjector（同一 SQLite 事务）
  -> session/message/part 表
```

- 不要在业务代码直接写 session/message/part；例外是 import 和 project-id 迁移。
- projector 对重复 `session.created`、缺失 sequence、revert boundary 缺失会 `Effect.die`。
- V2 `SessionStore`/`session_message` 仍存在，但 V1 runtime 只有少数路径使用。

## 11. 审查建议

按以下顺序读运行时：

1. `server/server.ts` + `httpapi/server.ts`：请求如何进入。
2. `session/prompt.ts` + `processor.ts` + `llm.ts`：一轮对话如何完成。
3. `session/run-state.ts` + `effect/runner.ts`：并发和取消。
4. `permission/index.ts`：工具授权。
5. `tool/registry.ts` + `session/tools.ts`：工具可见性与执行。
6. `core/event.ts` + `SessionProjector`：持久化和 replay。
7. `semantic/manager.ts` + `ProjectMapService`：语义冷启动。
