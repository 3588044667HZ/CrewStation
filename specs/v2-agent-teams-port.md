# V2 Agent Teams 移植计划

> Status: Phases 1-2 implemented (read services, APIs, parent tree, and V2 Agent Teams UI).
> 目标分支：`context-reconciliation`
> 结论：这是 runtime + API + UI 的整体移植，不是补几个 404 接口。

## 1. 目标

让 V2 Session 具备与 V1 Agent Teams 基本一致的能力：

- `dispatch`：花名册/即席组队、join/background、并发上限、预算、变体、autonomy、`task_id` 续聊。
- `team`：成员盘点、状态、等待权限、停止单个/全部后代。
- `agent_send` / `agent_inbox`：会话树内异步消息、hop/体积/速率限制、收件箱审计。
- `blackboard`：会话树共享 KV、版本、CAS、append。
- UI：Team / Blackboard / Inbox 独立窗口、成员状态与活动、打开子会话。
- 权限、事件、父会话通知、看门狗与 V1 行为对齐。

## 2. 现状

### V1 已有

- 工具：`packages/opencode/src/tool/{dispatch,team,agent-send,agent-inbox,blackboard}.ts`
- 数据服务：`packages/opencode/src/session/{blackboard,mailbox,peers,run-state,tree}.ts`
- 后台任务：`packages/opencode/src/background/job.ts`（包装 core `BackgroundJob`）
- HTTP：`/session/:id/children`、`/session/status`、`/session/:id/blackboard`、`/session/:id/inbox`
- UI：`packages/app/src/components/agent-teams-panels.tsx`、`pages/agent-teams.tsx`

### V2 当前缺口

- core 工具列表没有 `dispatch`、`team`、`agent_send`、`agent_inbox`、`blackboard`。
- core 没有 blackboard/mailbox/peers 的 V2 服务。
- V2 Session 创建没有 parentID 入口，也不能创建子会话。
- V2 没有 children/status/blackboard/inbox 的 current API。
- Agent Teams UI 仍调用 legacy SDK：`session.children`、`session.status`、`session.messages`、`session.blackboard`、`session.inbox`。
- V2 没有 agent-team 事件到 UI 的完整映射。

### V2 已有可复用基础

- 数据库表已存在：`session_blackboard`、`agent_message`、`session.parent_id`。
- `SessionV2.list` 支持 `parentID` 过滤和 location 查询。
- `BackgroundJob` 已在 core，支持 start/extend/wait/cancel/promote。
- `SessionExecution`/`SessionRunCoordinator` 已支持 wake/resume/interrupt。
- `Tool`、`PermissionV2`、`EventV2`、System Context 已可用于移植。
- `SessionV2` 已有 message/history/context 读取与 session 事件流。

## 3. 非目标

- 不引入跨进程/跨 server 的团队执行；仍保持 process-local drain。
- 不引入持久化 job 恢复；重启丢失运行态与 V1 当前行为一致。
- 不新增多用户、RBAC、scope 或设备 ACL。
- 不重做 V1 Agent Teams 的产品语义；优先行为对齐。

## 4. 设计

### 4.1 数据与核心服务

把 V1 的 blackboard/mailbox/peers/tree 逻辑移入 core V2：

- `core/src/session/blackboard.ts`
- `core/src/session/mailbox.ts`
- `core/src/session/peers.ts`（如仍需要 peer apply 逻辑）
- `core/src/session/tree.ts`（root/descendant 查询）

复用现有表：

- `session_blackboard(root_session_id, key, value, author_session_id, author_agent, version, timestamps)`
- `agent_message(id, root_session_id, from_session_id, from_agent, to_session_id, kind, body, hop, reply_to, status, time_created)`

V2 服务使用 `Database`、`EventV2`、`SessionV2`，不依赖 V1 的 `EventV2Bridge` 或 `SessionV1`。

### 4.2 Session tree

扩展 V2 Session：

- `SessionV2.create` 接受 `parentID`，写入 `session.parent_id`。
- 子会话标题沿用 V1 约定：`<task> (@<agent> subagent)`。
- 子会话 agent/model 从父会话选择或显式覆盖。
- 增加 children 查询；API 可以复用 `GET /api/session?parentID=...`，也可以增加 current `/api/session/:id/children` 供 UI 简化。
- 子会话状态直接来自 `SessionExecution.active`，不新增独立状态表。

### 4.3 工具移植

按 core V2 `Tool.make` / `Tool.withPermission` 重写：

- `agent_inbox`：只读 mailbox。
- `blackboard`：put/get/list/delete；`if_version` CAS。
- `agent_send`：目标解析、hop/body/rate 限制、权限询问、异步投递。
- `team`：status/stop；descendant 检查；权限询问。
- `dispatch`：最后移植；依赖子会话创建、BackgroundJob、prompt admission、并发信号量、预算、完成通知、看门狗。

权限 key 沿用 V1：`dispatch`、`team`、`agent_message`、`blackboard`。子代理默认拒绝 `dispatch`，由 agent 配置显式放开。

### 4.4 事件与 UI

事件优先复用现有 schema：

- `session.next.team.started` / `member.ended` / `ended`
- `session.next.blackboard.changed`
- `session.next.agent.message.sent`
- 如 V2 schema 缺失，补 `@opencode-ai/schema` 事件定义，再经 EventV2 发布。

UI 改造分两种路径：

1. **推荐**：AgentTeamsPage/TeamPanel 改用 current API：
   - `api.session.list({ parentID })` 替代 children。
   - `api.session.active()` 替代 status。
   - `api.message.list(...)` 替代 legacy message。
   - 新增 current blackboard/inbox API。
2. 兼容路径：V2 server 增加 legacy `/session/:id/{children,status,blackboard,inbox,message}` 适配层，保留现有 UI 不动。

优先 1；兼容层只在 UI 迁移阻塞时临时使用，不伪造空接口。

### 4.5 后台执行

- `dispatch` 使用 core `BackgroundJob`，job id = 成员 session ID。
- join 模式等待所有成员 `BackgroundJob.wait`。
- background 模式在成员完成后通过 mailbox/promptOps 通知父会话。
- 停止成员使用 `SessionExecution.interrupt` + `BackgroundJob.cancel`。
- 并发上限使用 Semaphore；预算在启动下一个成员前检查累计 tokens。
- 不实现重启恢复。

## 5. 分阶段

### Phase 0：方案

- 本文档。
- 确认 UI 走 current API，不新增 legacy 兼容层。

### Phase 1：只读数据面

- 移植 blackboard/mailbox core 服务（list/get）。
- 新增 current API：
  - `GET /api/session/:id/blackboard`
  - `GET /api/session/:id/inbox`
- 补 service 测试与 HTTP 测试。
- 此时 Team 面板仍可能不可用，但 Blackboard/Inbox 可读。

### Phase 2：Session tree 与 Team/Blackboard/Inbox UI

- SessionV2.create 支持 parentID；children 查询。
- UI 改用 current API 获取 session、children、active status。
- TeamPanel/BlackboardPanel/PeerInboxPanel 在 V2 下可显示。
- 暂无 dispatch，子会话需通过已有方式产生；本阶段主要验收数据链路。

### Phase 3：通信与共享状态工具

- 移植 `agent_inbox`、`blackboard`、`agent_send`、`team`。
- 权限、hop/rate/limit、CAS、descendant 检查。
- 补工具级测试（真实 session tree + mailbox/blackboard）。

### Phase 4：dispatch

- 子会话创建、并发、join/background、预算、variant、autonomy、task_id 续聊。
- 完成通知、watchdog、团队事件。
- 这是最大的一阶段，单独提交、单独回归。

### Phase 5：UI 收尾

- 独立窗口 build mismatch、成员活动轮询、事件刷新、空态与权限提示。
- 回归 Team/Blackboard/Inbox。

### Phase 6：文档

- 等 Agent Teams V2 稳定后再补用户手册。

## 6. 验收标准

- 单 lead + 2 成员 `dispatch(mode=join)` 成功，父会话收到聚合结果。
- `background` 模式完成后父会话收到 ≤2KB 通知，`task_id` 可续聊。
- `team status/stop` 能列出/停止后代，跨树目标被拒绝。
- `agent_send` 在 busy 目标上作为 steer 消费；idle 目标按 `wake_idle` 处理；hop/rate/body 限制生效。
- `blackboard` CAS/append/限额正确，UI 能读到条目。
- Blackboard/Inbox/Team 三个窗口在 V2 下不出现 404。
- V1 Agent Teams 测试保持通过。

## 7. 风险与待定

- V1 dispatch 深度依赖 V1 `TaskPromptOps`/`SessionV1` message parts；V2 需要等价 admission 和 prompt 注入层，需在 Phase 4 前单独确认。
- UI 附件/消息结构在 V1/V2 不同；TeamPanel 的 dispatch 元数据扫描需要适配 V2 assistant content。
- V2 没有 durable job 身份；与 V1 一致，仅 process-local。
- 是否保留 legacy 兼容层，需要 Phase 2 根据 UI 迁移成本决定。
- 事件命名、payload 和 UI 刷新策略需要与现有 schema 对齐。

## 8. 首批文件

- `packages/core/src/session/blackboard.ts`
- `packages/core/src/session/mailbox.ts`
- `packages/core/src/session/tree.ts`
- `packages/core/src/session.ts`（parentID/create/list）
- `packages/core/src/tool/*`（通信/团队工具）
- `packages/protocol/src/groups/session.ts`
- `packages/server/src/handlers/session.ts`
- `packages/app/src/pages/agent-teams.tsx`
- `packages/app/src/components/agent-teams-panels.tsx`
- `packages/app/src/context/server-sync.tsx`
