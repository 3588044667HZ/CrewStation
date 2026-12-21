# Agent Teams

Agent Teams 是本分支的核心差异化能力：主 Agent 派发多个子 Agent，子 Agent 在独立 session/context 中并行工作，并通过消息、共享黑板和生命周期通知协作。

## 1. 角色

```text
Lead session（build / plan / 任意 primary）
  ├─ dispatch -> 成员 A（子 session）
  ├─ dispatch -> 成员 B（子 session）
  └─ dispatch -> 成员 N（子 session）

成员之间：
  agent_send -> 同一 session tree 的 mailbox
  blackboard -> 同一 root session 的共享 KV
```

成员是真正的子 session：

- 有独立 session ID、message history、agent/model。
- `task_id` 可继续既有成员 session。
- 父 session 通过 `children`、`/session/status`、background job 观察成员。
- 成员默认不能再次 dispatch；需要 agent 配置显式放开。

## 2. 工具矩阵

| 工具 | 文件 | 作用 |
| --- | --- | --- |
| `dispatch` | `packages/opencode/src/tool/dispatch.ts` | 花名册/即席组队、并发、预算、join/background、完成通知、watchdog |
| `team` | `tool/team.ts` | 后代 status/stop、权限、输出截断 |
| `agent_send` | `tool/agent-send.ts` | 会话树内消息投递 |
| `agent_inbox` | `tool/agent-inbox.ts` | mailbox 审计读取 |
| `blackboard` | `tool/blackboard.ts` | 树内 KV、CAS、append |
| `context` | `tool/context.ts` | 当前/后代 session context 使用率 |

工具只在 `experimental.agent_teams` 开启时注册（`tool/registry.ts`）。

## 3. dispatch

### 输入

```ts
{
  team?: string
  tasks?: Array<{
    agent: string
    description: string
    prompt: string
    name?: string
    task_id?: string
    variant?: string
    autonomy?: string[]
  }>
  mode?: "join" | "background"
  concurrency?: number
  aggregate?: "concat" | "none"
  budget_tokens?: number
}
```

- `team` 读取 `opencode.json` 的 team 花名册；`tasks` 覆盖花名册。
- 成员上限 16；并发默认 4，clamp 1..16。
- `variant` 在派发前按成员实际模型校验；未知值直接失败。
- `autonomy` 是外部目录授权；高风险路径拒绝，与 deny 规则冲突会提前失败。
- `task_id` 为已有成员 session；仍在运行时新指令追加到当前轮之后。

### 并发与预算

- `Semaphore` 限制**同时运行**的成员数。
- `budget_tokens` 在启动/继续成员前检查累计 tokens；超出后停止后续成员，最终结果报告总 usage。
- `join` 等待全部成员并聚合 `<team>` XML。
- `background` 立即返回；成员完成/失败通过 `notifyCompletion` 注入父会话。

### 完成通知

- `<team_update>` 上限约 2KB，包含状态、摘要、tokens/elapsed；超长结果保留头尾并插入截断标记，完整结果留在成员 session，可用 `session_id`/`task_id` 回读。
- 同一 job 只通知一次：`notifiedCompletions` 以 `${sessionID}:${completed_at}` 去重。

### watchdog

background 模式下，父会话会收到 `<team_watchdog>`（≤512B）提醒：

- 成员等待权限超过阈值。
- 成员长时间无活动。

阈值环境变量：

```text
OPENCODE_EXPERIMENTAL_TEAM_WATCHDOG_INTERVAL_MS     default 60000
OPENCODE_EXPERIMENTAL_TEAM_WATCHDOG_PERMISSION_MS   default 300000
OPENCODE_EXPERIMENTAL_TEAM_WATCHDOG_INACTIVE_MS     default 600000
```

watchdog 状态在进程内（`watchdogFirstSeen`、`watchdogNotifiedAsks`、`watchdogNotifiedStalls`），重启丢失。

## 4. BackgroundJob

`packages/core/src/background-job.ts`：

- 进程内 registry，`id = 子 session ID`。
- 状态：`running | completed | error | cancelled`。
- 支持 `start`、`extend`、`wait`、`promote`、`cancel`。
- 不持久化；进程重启或 owner scope 关闭会丢失状态并中断工作。
- `extend` 用于对运行中成员续聊，保留 pending/tail 语义。

`packages/opencode/src/background/job.ts` 把 core registry 包成 InstanceState-scoped 服务。

## 5. team tool

- `op=status`：最多 32 个直接成员/后代；输出 ≤2KB；默认只列 running 成员（`all: true` 显示全部，header 带 `hidden` 计数）。
- 每行包含 state、activity、quiet、waiting_permission、tokens、cache_tokens、elapsed；当前为工具调用时增加截断的 `tool_input` 摘要（如 shell 命令）。
- `session_id` 加详情块：最后文本、pending 权限、最后一次工具调用（含 `input` 摘要）。
- `op=wait`：阻塞等待活动直接成员完成或 `timeout_ms`（默认 60000，最大 600000）超时；可传 `session_id` 只等一个后代；返回成员最终状态与详情块（≤6KB）。需要同步结果时优先用默认 `join` dispatch，已 background 成员用 `wait` 或等 `<team_update>`，禁止用 shell `sleep`/`Start-Sleep` + 重复 `status` 轮询。
- `op=stop`：停止单个成员或全部后代；目标必须在调用者 session tree 内。
- stop 走 `team` 权限 key，并级联取消 background job 与 pending 权限询问。

## 6. agent_send / agent_inbox

### 目标解析

- `to` 支持 session ID、`"parent"`、`"root"`。
- 目标必须在同一 session tree；跨树或自投递拒绝。
- 通过 parentID 上溯找 root。

### 限制

| 配置 | 默认 |
| --- | --- |
| `agent_message.max_hop` | 8 |
| `agent_message.max_body_bytes` | 8192 |
| `agent_message.max_per_minute` | 20 |
| `agent_message.wake_idle` | true |

- hop 取 mailbox 最近 hop + 1。
- 速率限制按发送 session 的 60s 窗口。
- 需要 `agent_message` 权限（`bypassAgentCheck` 可跳过）。

### 投递

1. `mailbox.record` 写 `agent_message`，状态 `queued`。
2. 忙碌目标：消息作为 steer 在下一个安全边界消费。
3. 空闲目标：
   - `wake_idle=true`：异步 `promptOps.enqueue`，标记 `delivered`。
   - `wake_idle=false`：保持 queued，下次 run 由 `SessionPeers.apply` 注入。
4. 投递在 fork 中执行，发送者不等待目标 run，避免互等死锁。
5. 投递失败保持 queued，后续 run 再注入。

`agent_inbox` 读取本 session 的 mailbox 审计记录。

## 7. blackboard

`packages/opencode/src/session/blackboard.ts` + `tool/blackboard.ts`：

- scope 是 root session tree。
- 操作：`put`（set/append）、`get`、`list`、`delete`。
- `if_version` 实现 CAS；版本冲突返回失败。
- 默认限制：单值 64KB、单树 256 key；可配置。
- 每次变更发布 `SessionEvent.BlackboardChanged`。
- 成员 prompt 自动附带黑板使用说明；key 约定由 lead 在任务中给出。

## 8. context tool

- 查询当前或指定后代 session 的 context 使用率、剩余 tokens、是否溢出。
- 输入 session 必须在调用者树内。
- 只读；不触发新 run。

## 9. UI

| 文件 | 作用 |
| --- | --- |
| `packages/app/src/pages/agent-teams.tsx` | 独立 Agent Teams 页面；读取 session、directory、view |
| `packages/app/src/components/agent-teams-panels.tsx` | Team/Blackboard/Inbox 面板 |
| `packages/app/src/components/dialog-team.tsx` | 团队 dialog |
| `packages/app/src/components/dialog-blackboard.tsx` | 黑板 dialog |
| `packages/app/src/components/dialog-peer-inbox.tsx` | 成员消息 dialog |
| `packages/app/src/components/panel-poll.ts` | 3s 轮询，页面隐藏时暂停 |

数据来源：

- `sdk().client.session.children/status/messages/blackboard/inbox`
- dispatch tool part metadata 用于补充成员状态
- `/global/health` 的 build 与 GUI build 对比，版本不匹配时提示

## 10. 配置

- `experimental.agent_teams` 开启工具注册。
- team 花名册在 `opencode.json` 的 `team` 配置；`max_parallel` 可作并发兜底。
- 子代理默认不放行 `dispatch`；需要显式 agent 配置。
- `agent_message` 配置控制 hop、体积、速率、wake。
- `blackboard` 配置控制 value/key 上限。

## 11. 审查清单

- [ ] 新成员是否真正独立 session，而不是共享 context。
- [ ] `task_id` 续聊是否在运行中正确追加，而不是丢弃。
- [ ] 并发限制是否限制实际运行成员，而不是等待数。
- [ ] budget 是否在启动/继续前检查，并报告总 usage。
- [ ] 完成通知是否去重，且不会阻塞父会话。
- [ ] watchdog 是否只提醒一次，并能在权限消失后清理状态。
- [ ] stop 是否校验 session tree 并级联取消 job/权限。
- [ ] agent_send 是否保持不阻塞、hop/rate/body 限制生效。
- [ ] mailbox 失败是否保持 queued，后续可注入。
- [ ] blackboard CAS/限额/事件是否正确。
- [ ] UI 轮询是否在页面隐藏时暂停，是否避免列表闪烁。
