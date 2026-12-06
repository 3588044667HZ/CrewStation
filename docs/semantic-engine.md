# 语义引擎（semantic-server）

语义引擎是本分支相对上游最重要的“重”能力之一。它把本机已安装、已授权的 JetBrains IDE 当作无头分析后端，为 agent 提供 `read_view`、`blast_radius`、`project_map`、事务编辑和测试验证。

## 1. 授权边界

硬约束：

- 只发现“IDE 装在哪里”，不读取、不判断、不绕过授权状态。
- 不捆绑、不下载、不修改、不重分发 JetBrains 软件、插件或授权材料。
- 引擎运行在用户自己安装并合法授权的 IDE 上。
- 任何 license 检测、激活、票据、绕过逻辑都不应出现在 semantic engine 中。

审查时看到新增的 license/auth 读取逻辑，应直接拒绝。

## 2. 进程与协议

```text
OpenCode server
  -> packages/opencode/src/semantic/manager.ts
  -> 选择/发现 IDE（ide.ts）
  -> java -jar semantic-server.jar <project> <locator>
  -> IntelliJ headless platform
  -> TCP 127.0.0.1:port, NDJSON JSON-RPC 2.0
  -> packages/opencode/src/semantic/client.ts
```

关键文件：

| 文件 | 作用 |
| --- | --- |
| `packages/opencode/src/semantic/ide.ts` | IDE 发现、JBR 定位、项目语言判断、启动命令 |
| `packages/opencode/src/semantic/manager.ts` | 每目录状态机、惰性 spawn、日志、失败冷却、idle timeout |
| `packages/opencode/src/semantic/transport.ts` | loopback TCP、NDJSON 分帧 |
| `packages/opencode/src/semantic/protocol.ts` | 请求/响应 schema、错误、常量 |
| `packages/opencode/src/semantic/client.ts` | RPC 客户端 |
| `packages/opencode/src/semantic/render.ts` | 把结构化结果渲染成模型文本 |
| `semantic-server/src/main/java/opencode/semantic/Launcher.java` | 可执行 jar 入口、sandbox、平台启动 |
| `semantic-server/src/main/java/opencode/semantic/JsonRpcServer.java` | TCP server、hello、subscribe、locator、空闲退出 |
| `semantic-server/src/main/java/opencode/semantic/IndexMonitor.java` | DumbService 轮询、索引进度事件 |
| `semantic-server/src/main/java/opencode/semantic/ProjectMapService.java` | 项目地图缓存与异步构建 |

## 3. 生命周期

1. `Semantic.Service` 按目录创建状态，初始 `idle`。
2. `init/status` 只物化状态，不启动守护。
3. 第一个语义请求调用 `ensureDaemon`：
   - 有显式 `semantic.command` 时直接使用；
   - 否则通过 `Ide.resolveLaunch` 在本机 IDE 中找 JBR + jar；
   - 在按项目/发行版隔离的 sandbox 中启动 IntelliJ。
4. 等待 locator 文件，连接 TCP，发送 `hello`，订阅 `notifications/indexing`。
5. `IndexMonitor` 用 `DumbService.isDumb` 近似索引状态；连续约 5 秒 smart 后标记 `ready`。
6. 之后每个 RPC 请求走同一连接；失败进入 `failed`，30 秒冷却后可重试。
7. instance dispose 时，自己 spawn 的守护会 shutdown/kill；复用的守护只断开连接。
8. idle timeout（默认 1800 秒）由守护侧退出。

## 4. 工具与能力

| 工具 | 服务 | 作用 |
| --- | --- | --- |
| `read_view` | `ReadViewService` | 文件视图、outline、diagnostics、definition anchor、read/unread coverage、delta reconcile |
| `blast_radius` | `BlastRadiusService` | 定义、callers、callees、入口、受影响文件、测试、风险 |
| `project_map` | `ProjectMapService` | structure/dependencies/hot 三种项目地图 |
| `edit_batch` | `EditBatchService` | 文件级公平锁、版本检查、路径保护、锚点、原子写、诊断增量 |
| `edit_transaction` | `EditTransactionService` | 多文件事务、journal、rename、启动恢复 |
| `verify_test` | `VerifyTestService` | shell 测试、超时杀进程、输出截断、测试结果解析 |

工具可见性由 `semantic.tools` 配置控制；默认只暴露 `read_view`，其余按需开启。

## 5. project_map 的缓存语义

`ProjectMapService` 与 `IndexMonitor` 是两套独立状态：

```text
IndexMonitor ready        = IntelliJ 索引可用
ProjectMapService ready   = 当前 view 的地图缓存已构建
```

- 第一次 `project_map` 请求触发全量后台构建。
- 构建中立即返回 `{ building: true, progress }`，渲染为 `project_map building N%`。
- 构建完成后缓存 structure/dependencies/hot，之后请求走 cache hit。
- 文件结构/`.idea` 模型变化会使缓存失效；普通内容变化会把 dependencies 标记为 dirty，下次 dependencies 请求重建。

当前进度实现：

- `startFullBuild` 设 `progress = 0`。
- `refreshTree` 后设 `0.1`。
- `scan`（目录遍历 + 入口扫描 + 依赖计算）完成后设 `0.9`。
- 渲染完成设 `1.0`。

扫描阶段可能占据绝大部分时间，因此外部长时间看到 `10%`。

## 6. 本机日志对应的排查结论

日志：

```text
09:13:55 semantic engine ready
09:14:08 project_map cache miss (full build); building...
09:15:39 project_map build done in 91766ms modules=706 files=6662 deps=1325 cycles=21
```

结论：

- 引擎没有卡死，也没有索引失败。
- UI 的 “index 完成” 对应 `IndexMonitor` ready，不代表 project_map 缓存已构建。
- 第一次 `project_map` 请求触发了独立的 91.8 秒全量构建。
- 构建期间工具按协议返回 `building 10%`，所以看起来像“停在 10%”。
- 构建完成后同一工具已能返回完整地图；这不是持久故障。

已实施（2026-12-06）：

1. **状态复用**：project map 构建时，manager 把 `phase` 设为 `project_map` 或 `project_map:<stage>`，并发布 `semantic.indexing`（status 仍为 ready）。UI 的 warmup bar 识别该 phase，显示 “Building project map... N%”，不再把“索引完成”等同于“地图已就绪”。
2. **阶段进度**：`ProjectMapService` 现在按 refresh/walk（10%）、entries（30%）、dependencies（70%）、render（90%）、ready（100%）推进，并在 building 结果里返回 `phase`；工具输出现为 `project_map building 30% (entries)`。
3. **工具等待**：`project_map` 首次遇到 building 时会每 2 秒轮询，最多等待 120 秒；通常在 91 秒的首轮构建后直接返回完整地图。超过 120 秒才回退为当前进度。
4. **未做预热**：仍按需构建；如果希望进一步消除首次等待，可后续增加可选预构建开关。

模型侧应把 timeout 后仍为 `project_map building` 理解为“可以稍后重试”，而不是失败。

## 7. 构建与测试

```powershell
# 构建 jar（需要本机 IDE 平台与 Git Bash）
bun run build:semantic

# 直接探测
bun run semantic-server/script/probe.ts
bun run semantic-server/script/map-probe.ts
bun run semantic-server/script/blast-probe.ts

# TS 侧测试
cd packages\opencode
bun test test/semantic
bun test test/tool/project-map.test.ts
```

`semantic-server/README.md` 和 `LLM-IDE-SPEC/` 是协议与构建的主要参考；注意 README 里仍有旧 `.opencode` 路径和“Unix socket”描述，实际运行时使用 TCP。

## 8. 审查清单

- [ ] IDE 发现是否只读“安装位置”，没有 license 读取。
- [ ] 新语言/新发行版是否只在 `JavaSupport`/`PythonSupport`/`JavaScriptSupport` 能力边界内声明。
- [ ] spawn 是否有全局并发闸门，避免多目录同时冷启动。
- [ ] 失败是否进入 `failed` 且有冷却，不会无限重试。
- [ ] instance dispose 是否只关闭自己拥有的子进程。
- [ ] `project_map` 缓存失效条件是否正确（结构 vs 内容）。
- [ ] `project_map` building 返回是否符合协议，工具是否安全处理。
- [ ] 事务编辑是否经过 `WriteGate`，journal 恢复失败时是否拒绝写。
- [ ] 输出是否有大小上限，避免把大文件/诊断直接塞进上下文。
- [ ] 进度/状态事件是否会误导 UI 或模型。
