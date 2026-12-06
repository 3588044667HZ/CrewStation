# Session 运行时与事件溯源

## 1. 数据模型

当前 V1 runtime 的主表：

| 表 | 文件 | 作用 |
| --- | --- | --- |
| `session` | `packages/core/src/session/sql.ts` | session 元数据、parent、directory、agent/model、权限、tokens |
| `message` | 同上 | V1 message JSON envelope |
| `part` | 同上 | V1 message part |
| `todo` | 同上 | session todo |
| `agent_message` | 同上 | agent teams peer message |
| `session_blackboard` | 同上 | agent teams 共享 KV |
| `event` / `event_sequence` | `packages/core/src/event/sql.ts` | durable event 与 aggregate sequence |
| `session_message` | `packages/core/src/session/sql.ts` | V2 形状消息；V1 runtime 只有少数路径使用 |
| `session_input` | 同上 | V2 输入队列 |
| `session_context_epoch` | 同上 | V2 Context Epoch |

结论：排查“消息为什么没写进去”时，先确认走的是 V1 `message/part` 还是 V2 `session_message`。

## 2. 事件溯源

```text
Session.Service.create/update/remove
  -> SessionV1.Event.*（durable）
  -> EventV2 commitDurableEvent
  -> 同一 SQLite 事务执行 SessionProjector
  -> event/event_sequence + session/message/part
  -> PubSub / GlobalBus -> SSE
```

关键文件：

| 文件 | 作用 |
| --- | --- |
| `packages/opencode/src/session/session.ts` | session 仓储，发布 `SessionV1.Event.*` |
| `packages/core/src/event.ts` | durable event、sequence、projector 事务、订阅 |
| `packages/core/src/session/projector.ts` | V1 session/message/part 投影 |
| `packages/schema/src/v1/session.ts` | V1 事件定义 |

不变量：

- 业务代码不应直接写 `session`/`message`/`part`；必须经事件 + projector。
- 例外：`cli/cmd/import.ts` 直接写表；`project/project.ts` 迁移 project-id。
- projector 遇到重复 `session.created`、缺失 sequence、revert boundary 缺失会 `Effect.die`。
- import/replay 必须保证 aggregate ID 与 sequence 一致。

## 3. Prompt 生命周期

```text
SessionPrompt.prompt
  -> admit()
  -> createUserMessage()
  -> loop()
  -> SessionRunState.ensureRunning/requestRun
  -> runLoop()
  -> SessionProcessor.process()
  -> LLM.stream()
  -> tools
```

### 3.1 接纳

`packages/opencode/src/session/prompt.ts`：

- `admit` 读取 session，清理 revert 状态。
- `createUserMessage` 解析 agent/model/variant/parts：
  - 文件 part -> Read 工具
  - MCP resource -> 读取/附件
  - 图片 -> normalize
- 消息写入 V1 事件，projector 投影到 `message`/`part`。

### 3.2 同步与异步 prompt

- `prompt` 在 session 忙碌时等待当前 run 完成。
- `promptAsync` 通过 `requestRun` 排队并立即返回；UI 主要依赖 SSE。
- HTTP `POST /session/:id/message` 的语义与 `prompt_async` 不同，审查客户端时注意。

### 3.3 run loop

每轮：

1. `MessageV2.filterCompactedEffect` 读取并重排 V1 历史。
2. `SessionReminders` / `SessionPeers` / `SessionLedger` 注入合成 part。
3. 创建 assistant message，解析 agent/model。
4. `SessionTools.resolve` 生成工具目录。
5. `ContextBudget.assembleSections` 组装 system prompt sections。
6. `processor.create` + `processor.process`。
7. 工具调用经 `ctx.ask` 进入 permission。
8. 退出条件：finish 不是 `tool-calls`/`unknown`、无未完成工具调用、parent 匹配。

## 4. Runner 与并发

`packages/opencode/src/session/run-state.ts`：

- 每个 session 一个 `Runner`。
- `ensureRunning`：当前 run 忙时等待。
- `requestRun`：只保留一个 pending 槽；第三次请求可能不会立即调度。
- `startShell`：shell 专用入口。
- `cancel`：先取消 background job，再取消 runner。

`packages/opencode/src/effect/runner.ts` 是进程内实现；job 状态不持久化，重启丢失。

审查 agent teams 并发、`agent_send`、dispatch 时，先确认这里的单 pending 行为。

## 5. Processor 与 LLM

`packages/opencode/src/session/processor.ts`：

- 消费 `LLMEvent`。
- 维护 text/reasoning/tool part、snapshot、usage/cost、finish reason。
- 处理 tool call 生命周期、doom loop、retry、compaction 标记。
- `needsCompaction` / `blocked` / `sawVisibleContent` 控制 loop 退出。

`packages/opencode/src/session/llm.ts`：

- 选择 AI SDK 或 native runtime。
- `session/llm/request.ts` 组装 system/messages/tools/params/headers。
- `packages/llm` 提供 native route/protocol/client。

已知风险：

- `Effect.retry` 每次尝试只重置 `currentText`/`reasoningMap`/`sawVisibleContent`；已写入的 partial part、snapshot、toolcalls 不会清理。部分流失败后重试可能产生重复 part。
- doom loop 阈值 3；触发 `doom_loop` 权限。
- `ctx.ask` 失败/拒绝会影响 loop continuation，取决于 `experimental.continue_loop_on_deny`。

## 6. Compaction

`packages/opencode/src/session/compaction.ts`：

- `isOverflow` 根据 model context/input limit 与配置判断。
- 超限时写入 compaction user message + compaction part。
- 下一轮 `process` 生成 summary assistant message。
- `MessageV2.filterCompacted` 投影为 `[compaction, summary, retained-tail, ...]`。
- `prune` 在 run 结束后异步清理旧 tool output；`PRUNE_MINIMUM`、`PRUNE_PROTECT` 控制阈值；`skill` 输出受保护。
- subagent session 会保留 task brief（metadata 或首条 user text），避免 compaction 丢失目标。

## 7. Context 预算

`packages/opencode/src/session/context-budget.ts`：

| Section | 默认预算 |
| --- | --- |
| base | 48K chars |
| user | 32K |
| environment | 16K |
| instructions | 32K |
| mcp | 32K |
| packs | 16K |
| team | 8K |
| skills | 40K（或模型窗口 2%，最多 10k tokens） |

总 system context 预算：

```text
context * 4 chars/token * 15%
clamp: 12,000 .. 160,000 chars
```

按 priority 分配，按 stability（static -> session -> turn）排序，避免 turn 内容破坏 provider cache。

## 8. 事件与 SSE

- `/event` 按当前 instance directory/workspace 过滤。
- `/global/event` 广播全局事件。
- `EventV2Bridge` 自动附加 Location 信息。
- 每个 SSE 订阅者一个无界 Queue，无背压。

## 9. 已知审查点

- Processor 重试状态未完全重置。
- `Session.diff` 是空 stub；实际 diff 在 `SessionSummary.diff`。
- `Session.remove` 内部吞掉删除错误，路由仍返回成功。
- V1/V2 两套消息表并存。
- 直接写表绕过事件溯源（import/project-id 迁移）。
- SSE 无背压。
- Session store/projector 的 die 条件需要 import/replay 测试覆盖。

## 10. 审查清单

- [ ] 新写路径是否经 durable event + projector。
- [ ] aggregate ID 与 sequence 是否一致。
- [ ] 是否正确使用 V1 表，而不是误写 V2 表。
- [ ] Runner 单 pending 槽是否满足并发需求。
- [ ] processor retry 是否可能重复 part。
- [ ] compaction 是否保留 subagent brief 与关键上下文。
- [ ] context budget 是否按 priority/stability 分配。
- [ ] SSE 订阅是否有上限或背压。
- [ ] session 删除/回滚失败是否被吞掉。
