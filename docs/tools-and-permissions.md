# Tool 注册、可见性与权限

## 1. 总链路

```text
ToolRegistry
  -> builtin tools
  -> plugin tools
  -> pack tools
  -> MCP tools
  -> SessionTools.resolve
  -> AI SDK tool objects
  -> SessionProcessor
```

核心文件：

| 文件 | 作用 |
| --- | --- |
| `packages/opencode/src/tool/registry.ts` | 工具注册、显隐、MCP/plugin/pack 合并 |
| `packages/opencode/src/tool/tool.ts` | `Tool.define`、exposure、参数解码、截断 |
| `packages/opencode/src/session/tools.ts` | 把 tool def 转成 AI SDK tools，合并 MCP 资源工具 |
| `packages/opencode/src/tool/activation.ts` | deferred 工具激活 |
| `packages/opencode/src/session/processor.ts` | 执行工具、写 tool part、处理结果 |

## 2. Exposure

`Tool.Exposure`：

| 值 | 含义 |
| --- | --- |
| `direct` | 默认可见，进入模型 tool list |
| `deferred` | 不在初始列表，经 `fallback_option_direct` 或激活后使用 |
| `hidden` | 不可见，但可被内部解析/执行 |

`ToolRegistry.tools()` 只返回 visible；`all()` 返回可执行集合。`SessionTools.resolve` 同时构建：

- `catalog.visible`：模型可见
- `catalog.execution`：可执行
- `catalog.active` / `hidden` / `activated`：请求前过滤

`fallback_option_direct` 负责把 deferred 工具激活。

## 3. 内建工具分组

| 组 | 工具 |
| --- | --- |
| 文件 | `read`、`write`、`edit`、`apply_patch`、`glob`、`grep`、`read_view` |
| Shell/进程 | `shell`、`lsp` |
| 交互 | `question`、`todo`、`skill`、`task` |
| Web | `webfetch`、`websearch` |
| MCP | `mcp`、`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource` |
| 语义 | `blast_radius`、`project_map`、`edit_batch`、`edit_transaction`、`verify_test` |
| Agent Teams | `dispatch`、`team`、`agent_send`、`agent_inbox`、`blackboard`、`context` |
| 输出 | `tell_user`、`show_image`、`fallback_option_direct` |
| Code Mode | `code_mode`（experimental） |

## 4. 执行管线

```text
model tool call
  -> AI SDK execute
  -> plugin tool.execute.before
  -> tool.execute(args, ctx)
  -> ctx.ask -> Permission.ask
  -> result
  -> plugin tool.execute.after
  -> processor.completeToolCall
```

- `ctx.ask` 合并 `agent.permission` 与 `session.permission`。
- `ctx.metadata` 更新 tool part 的 running 状态。
- 输出经 `Truncate` 截断；完整输出可落到 tool-output store。
- abort 后仍完成 tool call，避免历史中留下未完成调用。
- `Tool.InvalidArgumentsError` 是 canonical “重写输入”错误，模型会收到可读提示。

## 4.1 Shell 工具的 Windows/Gradle 特殊行为

### 背景：为什么 Windows 上 Gradle 构建会拖住 shell 工具

- Windows 进程通过 `CreateProcess` 创建，可继承句柄会被复制到子进程；父进程退出不会自动关闭其他进程持有的句柄。
- Node/libuv 的 `stdout`/`stderr` 是匿名管道，Node 的 `exit` 事件只表示直接子进程退出，`close` 事件要等所有写端句柄关闭（管道 EOF）。
- Windows 上 `gradlew`/`gradle` 启动的 Gradle/Kotlin daemon 是独立常驻 JVM，会继承 shell 的 stdout/stderr 写端；构建结束后 client 退出，但 daemon 仍持有写端，导致 `close` 迟迟不到。
- 旧实现中 `handle.exitCode` 等待 `close`，于是 shell 工具表现为“构建早就结束但调用卡住”；杀掉 daemon（或使用 `--no-daemon`、把输出重定向到文件）才会立即返回。

### 当前适配

- `packages/core/src/cross-spawn-spawner.ts`：收到子进程 `exit` 后先等待 300ms 让正常 stdout/stderr 排空；`close` 先到仍正常结算，否则按 `exit` 退出码结算，避免继承管道造成无限等待。仅影响退出结算时机，不会自动杀掉 daemon。
- `packages/opencode/src/tool/shell.ts`：Windows 下识别 `gradle` / `gradlew` / `gradlew.bat` / `gradle.bat` 命令；若命令未显式带 `--daemon` 或 `--no-daemon`，自动注入 `GRADLE_OPTS=-Dorg.gradle.daemon=false`，并保留已有 `GRADLE_OPTS`。非 Windows 或非 Gradle 命令不变。
- `packages/opencode/src/tool/shell/prompt.ts`：Windows shell prompt 提示 Gradle/Kotlin daemon 的管道行为，建议使用 `--console=plain`，大输出重定向到日志文件后再用 Read/Grep 查看。

### 边界与代价

- 已存在的 Gradle daemon 不会被停止；显式 `--daemon` 仍尊重用户选择（此时依赖 300ms exit grace 避免管道阻塞）。
- 300ms grace 极端情况下可能截断子进程退出后延迟到达的尾部输出；大输出或长构建建议重定向到文件。
- abort/timeout 仍走原有进程终止路径（Windows 使用 `taskkill /T /F`），与 daemon 继承管道问题相互独立。
- 相关测试：`packages/core/test/effect/cross-spawn-spawner.test.ts`（后代持有 stdout 仍快速结算）、`packages/opencode/test/tool/shell.test.ts`（Windows Gradle 环境注入规则）。

## 4.2 Windows PowerShell 5.1 兼容性预检

- Windows 默认 shell 为 `pwsh → powershell 5.1 → Git Bash → cmd.exe`；本机若未安装 `pwsh`，实际为 **Windows PowerShell 5.1**。工具 ID/权限键仍保留历史兼容名 `bash`，但提示按实际 shell 生成。
- `packages/opencode/src/tool/shell/prompt.ts` 在 PowerShell profile 中明确 "NOT bash"、每次调用新进程（`cd`/变量不持久、用 `workdir`）、禁止 `&&`/`||`（5.1）、`2>$null`/`Out-Null` 替代 `/dev/null`、`$env:NAME` 替代 `export`/`NAME=value`、here-string 规则、`.\script.bat` 调用方式、避免 Unix 工具和 PS7-only 语法。
- `packages/opencode/src/tool/shell.ts` 导出 `powershell51Incompatibilities(command)`：引号/here-string/注释感知扫描，高置信度检测 `&&`/`||`、`<<`、`/dev/null`、`export`、`source`、`NAME=value`；仅在 Windows PowerShell 5.1 下、解析/权限请求/执行前拒绝并返回改写建议。`pwsh`、Git Bash、cmd 不受影响。**不做静默自动改写**。
- UI：Settings → General → **Shell tool** 选择机器上可用的 shell（`pty.shells` / `Shell.list`，`acceptable=false` 标为 terminal only），写入 `config.shell`；旁边的 **Shell prompt** 编辑当前生效 shell 的附加提示词，按 shell 名称写入 `config.shell_prompt[shell]`（如 `powershell`、`bash`、`cmd`）。
- 后端 `ShellPrompt.render` 将 `config.shell_prompt[Shell.name(shell)]` 作为 “User-defined instructions for <shell>” 追加到 shell tool description 末尾；空值忽略；不会替换内置安全/语法 guardrails。
- 相关测试：`packages/opencode/test/tool/shell.test.ts`（提示 guardrails、检测纯函数、PowerShell 5.1 预检在权限询问前拒绝、shell-aware chain 测试）。

## 5. 权限

### 规则评估

`packages/opencode/src/permission/index.ts`：

```text
evaluate(permission, pattern, sessionApproved, agentRuleset)
  -> findLast(match)
  -> default: ask
```

- 显式 `deny` 立即失败。
- session 级 `always` 批准优先于 agent ruleset。
- 全部 `allow` 直接通过。
- 仍为 `ask` 时读取 `auto_approve`。

### auto_approve

```ts
auto_approve:
  | boolean
  | {
      global?: boolean
      directories?: Record<string, boolean>
      sessions?: Record<string, boolean>
    }
```

scope 优先级：

```text
session true -> session false -> directory true -> directory false -> global true -> ask
```

- `false` 会压过更宽范围的 `true`。
- 只处理会 ask 的请求，不绕过 deny。
- 命中时发布 `permission.auto_approved`，带 scope。
- 全局配置只改 `auto_approve` 时发布 `permission.policy_updated`，服务重新评估 pending。

### 超时与 pending

- 默认 10 分钟；`OPENCODE_PERMISSION_TIMEOUT` 毫秒覆盖。
- 超时发布 `permission.replied(reject)` 并抛 `TimedOutError`。
- pending 是进程内状态；instance dispose 全部 reject。
- `reject` 会拒绝同一 session 的所有 pending。
- `always` 把 patterns 加入 session 级 approved。

## 6. MCP

- `packages/opencode/src/mcp/*` 管理 server、client、tool catalog、auth。
- MCP 工具通过 `mcp.tools()` 动态加入。
- MCP resource 工具在 server 支持 resources 时注入。
- MCP 动态工具名需要进入 active 列表；否则可能在 `visibleToolNames` 过滤时丢失。
- 这是一个待验证的回归点：用启用 MCP server 的 session 检查工具是否出现在模型 tool list。

## 7. 语义工具

- `read_view` 默认暴露；其余由 `semantic.tools` 开启。
- 语义工具在 engine 未 ready 时返回 `project_map unavailable` / indexing 进度，不抛异常到会话。
- `project_map` building 时工具内部有限等待（120s），见 `docs/semantic-engine.md`。
- 语义工具写操作必须经 `WriteGate` 与 journal 恢复检查。

## 8. Agent Teams 工具

- 只在 `experimental.agent_teams` 开启时注册。
- 子代理默认无 `dispatch` 权限；需要 agent 配置显式放开。
- `agent_send` 需要 `agent_message` 权限。
- `autonomy` 外部目录在派发前校验；高风险路径拒绝。
- 详见 `docs/agent-teams.md`。

## 9. 审查清单

- [ ] 新工具是否有明确 `exposure`，是否进入正确的 active/visible 集合。
- [ ] 参数 schema 是否严格；未知字段是否兼容。
- [ ] 执行前是否触发 plugin hooks。
- [ ] 是否通过 `ctx.ask` 请求正确权限 key/pattern。
- [ ] `always`/`deny`/`auto_approve` 顺序是否保持。
- [ ] 输出是否截断，完整输出是否有上限和清理。
- [ ] MCP 动态工具是否可见（重点回归）。
- [ ] 语义工具是否在 engine 不可用时安全降级。
- [ ] Agent Teams 工具是否只在开关开启时注册。
- [ ] abort 后 tool part 是否完成，历史是否一致。
