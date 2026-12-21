# Spec：Agent Team 记忆、锚点与生命周期决策记录

- 状态：决策已冻结；第一轮实验已开始（2026-12-15）
- 日期：2026-12-15
- 目的：固化 Agent Team 记忆理论讨论结果，避免实现/compact 后丢失上下文
- 关联：`specs/agent-teams.md`、`specs/agent-teams-management.md`、`specs/subagent-context.md`

---

## 1. 核心本体

### 1.1 严格记忆

- **记忆**：agent 在任务提交前，为继续自身工作而保留的私有过程状态，包括 reasoning、工具调用及结果、内部计划、未发布草稿、私有 scratch。
- 记忆只属于产生它的 agent 身份；只有同一 agent ID 可以续写、恢复、检索自己的记忆。
- **compact 是身份内的自我操作**：compact 产物只允许本人续写，不因“过往相似”“任务分支”等理由转移给其他 agent。
- 成员被 compact 后的记忆不转移；root 与成员同样适用。

### 1.2 发布、观察与完成

- **发布**：把内容从私有过程提交到另一个作用域的动作。发布可以发生 0、1 或多次，不要求任务完成。
- **完成**：任务/运行的生命周期状态，与发布、观察正交。
- **output/evidence**：一次发布产生的内容；最终结果只是发布序列中的一个版本。
- **观察**：另一个 agent 读取或接收某个发布版本，进入观察者自己的私有经历；不是记忆转移。
- **artifact**：由某个 agent 发布、可寻址、带版本与来源的公共/半公共内容对象（如 spec、报告、diff、测试结果）。
- **blackboard**：团队共享协调/发布通道，不是记忆库；可承载小结论或对 artifact 的引用/claim。
- **公开可见 ≠ 自动送达**：发布到 blackboard/artifact 只表示可被发现/读取；谁读取，谁才产生观察。

### 1.3 身份边界

- **root 绝不允许外来记忆**。root 只拥有：
  - 自己的私有经历
  - 自己的休眠自我记忆（compact 后可由本人检索的原文/索引）
  - 外部观察与证据（工具结果、消息、任务板、artifact）
- **成员允许来自主 agent 显式定制的记忆**，但它是带来源的任务资料，不是成员自己的经历。
- **成员之间禁止直接传递记忆视图，甚至部分记忆**；横向记忆流动为零。
- 成员向上只提交公开成果：结果、证据、artifact、任务板更新；私有记忆与 compact 永不向上流动。
- 成员是消耗品；替换成员靠父 agent 从自己的经历和公开证据中**重新投影**，不是复制旧成员记忆。
- 大多数 agent 视为善意；禁止外来记忆主要是保护身份连续性与语义边界，不是防御恶意夺舍。

### 1.4 发布版本与撤回

- 已发布内容可以修改/撤回：修改产生新版本、撤回产生撤回声明；发布事件与历史版本不可篡改。
- 已经观察到旧版本的 agent，其私有经历中保留当时看到的版本；后续版本/撤回只作为新的观察。
- 不允许任何 agent 修改另一个 agent 已经观察到的内容。

### 1.5 artifact 的作者独占

- artifact 采用**作者独占**：只有原作者能发布该 artifact 的新版本/撤回；每个版本记录作者。
- 其他成员不能修改原作者的 artifact；如需基于它迭代，只能创建引用原 artifact 的衍生 artifact。
- artifact 版本不可变，历史可追溯；默认不随成员归档/删除消失。

---

## 2. 成员记忆规则

### 2.1 记忆视图

- 成员真正的心智由四层组成：
  1. 身份/角色/能力
  2. 从主 agent 继承的 Memory View（外部任务资料）
  3. 成员自己的私有经历/记忆
  4. 共享 Task State 与 Artifact 引用
- fresh / curated / fork / resume 是同一机制的不同参数：
  - fresh = 空继承
  - curated = 选择部分视图
  - fork = 选择主 agent 全部已完成 transcript（fallback）
  - resume = 继续成员自己的历史记忆
- 任意纯对话选区是**一等能力，不是默认注入路径**；噪声由 View Policy 控制，而不是取消该能力。

### 2.2 curated memory 硬规则

> **curated memory 必须作为带来源的外部上下文存在，不得伪装成成员自己的经历。**

- 它应带来源、范围、用途标签，明确“不是我的行为/经历”。
- 只有 fork 才采用“继承某人经历”的语义；fork 仅作为 fallback，不是普通定制方式。
- 成员自己的 assistant/tool 轨迹才属于其私有经历。

### 2.3 reasoning 与工具调用

- reasoning 与工具调用**可选**，但提示/文档中明确建议尽量不要选。
- reasoning 默认不选：跨模型格式不保证、噪声大、容易强化续写别人思路。
- 工具调用/结果可通过既有 call id 或所在文本引用选择；不默认把整段内部调用轨迹灌给成员。

### 2.4 Snapshot / Live

- 不存在全局默认；一致性是每个引用的显式属性。
- 不可变来源（历史 turn、已冻结 artifact 版本、工具调用记录）天然是 snapshot。
- 可变共享对象（任务板、黑板、工作区文件）天然 live；若需过去状态，必须显式 pin/version。
- 允许存在 profile 默认，但必须是有名字、可解释、可覆盖、可验证的任务策略，不是隐藏默认。

### 2.5 compact 与父 agent 更新

- 父 agent 不强制再次注入被成员 compact 掉的资料；尊重成员的压缩判断，包括对 must / do not 等硬约束的理解。
- 父 agent 可以更新/替换给成员的定制资料，但概念上概率低；更新必须显式。
- 资料更新采用**追加带版本的新资料事件，旧资料标记 superseded**；成员自己的私有经历不受影响，父 agent 不能修改成员私有记忆。
- 成员 compact 时保持三类边界：自己的经历（self）、父 agent 给的任务资料（inherited，带来源）、共享证据（evidence），不融合成“我记得我做过……”。
- 父 agent 获得成员结果后，负责验收；结果偏离契约时以新的反馈/观察处理，而不是强制重注入记忆。

---

## 3. 锚点与记忆选择

### 3.1 内容原生锚点优先

不额外给所有历史消息注入全局锚点；选区边界必须是模型实际看到的文本/结构里已经存在的标识符。

锚点分三类：

1. **artifact/文件**：`path` + 行范围/章节标题（长文本、spec、报告、代码首选）
2. **tool 原生**：已有 tool call id、工具名/结果引用
3. **文本引用锚点**：对话原文中的短引用
   - `fromText` / `toText` 必须是模型可见 transcript 中的字面子串（允许空白规范化）
   - 从 `fromText` 起点到 `toText` 终点；省略 `toText` 时选所在整个 message/part
   - 也支持用“包含某唯一原文的 turn/message/part”做容器定位

### 3.2 歧义策略（已定）

- **文本引用必须唯一匹配**；出现多次或找不到时直接失败，提示加长引用。
- 不做模糊匹配、不猜。
- `toText` 必须出现在 `fromText` 之后。
- 解析完成后冻结为 snapshot view；后续源消息变化/compaction 不影响。

### 3.3 内容原生锚点的边界

不擅长处理：重复模板/空行/纯数字等没有唯一文本的内容；模型看不到的隐藏 reasoning；极长单行中无独特短语的片段。

应对：
- 加长引用上下文，或选所在整个 part/message
- 先把内容落到 artifact，再用行号/章节
- 使用已有 tool call id
- 解析失败明确报错，不静默省略/不模糊猜测

### 3.4 剪裁不重新输出

- 主 agent 只提交选区坐标/引用；harness 从不可变事件记录解析原内容，生成不可变 Memory View。
- 不让模型把选中内容重新输出到工具参数。
- 选区成本仅为少量引用 token；不引入常驻锚点成本。
- 全量 fork 只是最大视图 fallback，不是默认。

---

## 4. 任务板、归档与删除

### 4.1 任务板

- 同意引入共享任务板，作为结构化协调语义。
- 至少需要表达：任务、状态、owner、依赖（blockedBy/blocks）、证据/artifacts、版本/并发保护。
- 工具面/字段精确形态留作实验设计（单工具带 action 或扩展 `team` op 等）。

### 4.2 删除成员 = 归档

- 删除成员语义为归档：不再出现在默认 list / 常用 team 面板；不能领取新任务、不接收新消息；私有记忆、transcript、artifact 引用不删除。
- 归档不删除记忆；物理清除为独立 purge 操作，不叫删除成员。
- 已归档成员不能被默认路由消息/自动补执行归档期间任务；归档期间完全停止代理能力。
- 归档保留成员名字映射，不允许直接复用同名；restore 冲突需显式改名并保留旧名历史。
- restore 允许且必须显式；沿用同一成员 ID 与原私有记忆；restore 记录显式断点事件（归档时间、恢复时间、恢复时任务板/artifact 状态），成员应知道“我离开过一段时间，世界可能变了”。
- 恢复后的上下文可基于自己的记忆重建压缩视图，不保证原上下文原样恢复；重建视图必须标明是恢复视图。

### 4.3 归档阻塞

- 成员名下存在未完成任务时**阻塞归档**；必须先显式转交任务或释放为无主/阻塞状态。
- 不允许归档导致任务静默消失或悬空 owner。
- 归档不破坏引用：其他任务/artifact 可继续引用其历史成果，但不能因此把成员重新变为活跃代理。

---

## 5. 状态与控制面

### 5.1 被动观测优先

- agent 急眼/卡住时不会可靠填写结构化状态，因此状态控制面必须优先由 harness 被动产生，不依赖成员配合。
- 成员主动发布的 `agent_send`、阶段报告、artifact、完成结果只是可选补充。

### 5.2 当前实现基础

- `team` 工具 `status`：state、activity（tool 名/类型）、quiet、waiting_permission、tokens、elapsed；detail 有 pending permission、last tool、last_text。
- `dispatch`：completion/error 的 `<team_update>`、waiting_permission watchdog、stalled watchdog；通过 mailbox + synthetic parent prompt 送达。
- `agent_send` / `agent_inbox`：成员主动通信。

### 5.3 控制面边界

- 算控制面：生命周期状态、任务归属、心跳/最近活动时间、最近操作类别（工具名/状态/错误分类）、等待原因、pending permission 摘要、tokens、elapsed、预算。
- 不算控制面：reasoning 内容、工具参数/结果内容、私有文本。
- **`last_text` 作为 legacy 诊断例外保留**：不在当前阶段强行删除；不进入新记忆继承/成员定制/归档理论，新功能不依赖它扩展。

### 5.4 实验性改进

以下当实验性尝试，不强制：

- running 时不要出现 `activity=- quiet=-`；心跳应始终有值
- `tokens` 明确是否含 cache；避免用累计计费 token 误判循环
- `step-finish` 不覆盖最后一个有意义的工具/文本活动
- `agent_send` 唤醒成员/普通 `task` 子代理的完成通知统一（困难时保留轮询）
- 不强制新增 `blocked/progress` 结构化状态协议
- 现有 `dispatch/team/agent_send/watchdog` 语义与工具名不重写

---

## 6. 评估（第一轮纯自动粗评）

- 主指标：`rounds_to_completion`（用户可见轮次，越少越好）。
- **用户显式要求 team 不自动算失败**：`user_team_instruction`（如“你可以 dispatch”“用 team”“用任务板”）是中性事件，可能来自用户赶时间、显式偏好、组织约束或测试意图，不单独扣分，否则会误杀正常任务。
- **真正失败是 `missed_delegation`**：任务适合委派，但 root 没有主动委派，用户只好提醒。判定条件：
  1. 任务/阶段符合可委派特征（独立工作流、可并行、多文件/多部分、噪声探索、上下文重等），实验中可由预标注或自动粗特征判断；
  2. root 在提醒前未主动使用 `dispatch` / 合适的团队操作；
  3. 用户随后显式提醒使用 team/dispatch/任务板；
  4. 排除用户赶时间等外部约束导致的直接指令（可用“尽快/赶时间/来不及/asap”等粗线索 + 场景标注）。
  满足以上条件才标记该任务 team 交互失败。
- root 团队操作熟练度（自动粗评，不依赖自我汇报）：
  - 在适合委派且无用户显式 solo 指令的任务上，root 主动使用 `dispatch` / `task` / `team` 的比例（用户赶时间时直接要求 dispatch 仍算正确使用）
  - 任务板采用：创建、更新、完成、依赖操作次数
  - 记忆选择：curated / fresh / fork 使用次数与规模
  - 过程监控：status / watchdog / inbox 查询及 stop / restore 处置
  - 结果验收：成员结果后的测试、diff、读取等验收动作
- 护栏指标：任务成功率、空响应/卡住率、主/成员上下文 token、archive/restore 一致性。
- 同时跑 solo 基线；长项目不等于适合 team，必须有对比。
- 第一轮用自动粗评；人工/LLM 细审留到后续。

---

## 7. 实现原则与非目标

- 新能力按新语义实验；现有团队范式能持续就不重写。
- 不因理论优雅强制重构旧接口；不做大规模 schema/事件总线改造。
- 不自动切换/降级模型；沿用单强模型原则。
- 不复制外部 harness 全套协议；不引入新的 harness/copy。
- 不默认 fork；不默认 snapshot/live；不默认注入原始对话；不默认让模型调用记忆打包工具。
- 不把成员私有记忆/compact 纳入新成员或 root 记忆。
- `last_text` 的例外仅限旧诊断字段，不扩展成读取私有记忆的通道。

---

## 8. 待实验确定项

- 第一个实验切片最终范围（建议最小闭环：内容原生引用锚点解析 + curated memory 来源标注注入 + 自动粗评埋点；任务板/归档阻塞作为第二层）
- 任务板工具面与字段最终形态
- 成员间直接发送 output 的限制（现有 `agent_send` 通信保持不变；output 不是严格记忆；是否需要收窄待实验）
- 归档成员恢复后的上下文重建具体形式
- 被动状态指标具体增量

---

## 9. 第一轮实验实现（2026-12-15）

已实现最小闭环：

### 9.1 内容原生锚点 + curated memory 注入

- 文件：`packages/opencode/src/session/memory-view.ts`
- selector：`{ fromText, toText?, include?: ["user"|"assistant"|"tool"|"reasoning"], label? }`
- 默认 `include` 为 `["user","assistant"]`；tool/reasoning 可选但描述中明确建议尽量不用。
- `fromText` / `toText` 对 parent 可见 transcript 做唯一匹配（空白规范化）；歧义、缺失、空引用、顺序错误均失败并要求加长引用。
- 只搜索 parent 当前会话中非 synthetic 的已纳入类型 part；排除当前正在执行的 assistant message。
- `toText` 省略时选 `fromText` 所在整个 part；解析结果冻结为 snapshot view。
- 通过 `task.memory` 与 `dispatch.tasks[].memory` 传入；解析失败在创建子会话前中止。
- 注入格式为 `<curated_memory source="parent_agent" snapshot="true">` + `<memory_view ...>`，明确声明为 parent 选择的 external task context，不是成员自己的经历/行为；随后才是任务 prompt。
- tool metadata 记录 memory manifest（labels、selectors、chars/bytes、source message/part refs），不记录正文副本。

### 9.2 自动粗评埋点

- 文件：`packages/opencode/src/session/team-experiment.ts`
- 日志文件：`<Global.Path.data>/team-experiment/events.jsonl`（本机即用户数据目录下）
- 已记录事件：
  - `user.message`（仅 root session 非 synthetic 用户消息）：`teamInstruction`、`urgency`、`chars`
  - `team.task`：parent/root/member session、agent、memory views
  - `team.dispatch`：parent/root、members、每成员 memoryViews
  - `team.control`：`team` 工具 status/stop/archive/restore
  - `team.board`：`team_task` 工具 create/update（含 status/version/owner）
  - `team.artifact`：`artifact` 工具 create/publish/retract（含 artifactID/version/derivedFrom 数量）
- 报告脚本：`packages/opencode/script/team-experiment-report.ts [events.jsonl]`
  - 输出 per-root：`rounds`、`teamInstructions`、`teamInstructionsWithoutUrgency`、`missedDelegationCandidates`、`teamTasks`、`teamDispatches`、`memoryMembers`、`memoryViews`、`teamStatus`、`teamStops`、`taskBoardOps`、`taskBoardCompleted`、`teamArchives`、`teamRestores`、`artifactOps`、`artifactVersions`、`artifactRetractions`、`derivedArtifacts`
  - `user_team_instruction` 本身不判失败；仅当非 urgency 的 team 指令出现且自上一轮 root 用户消息以来无 task/dispatch 动作时，记为 `missedDelegationCandidates`（粗评候选，仍需结合任务是否适合委派）。

### 9.3 第二层：任务板与成员归档/restore

- 任务板：
  - 新增 `team_task` 工具，按 root session 共享，支持 `create` / `update` / `get` / `list`
  - 表 `team_task`（迁移 `20261215233000_team_tasks` + `schema.gen.ts` 同步）；`TeamTask` 服务位于 `packages/opencode/src/session/team-task.ts`
  - 字段：subject、description、status（pending/in_progress/completed）、owner、blockedBy、evidence、version；支持 `version` CAS
  - 依赖必须存在、禁止自依赖和环；存在未完成 blockedBy 时禁止进入 in_progress/completed
  - 根 session 删除时清理任务板；`team.board` 埋点计入报告
- 成员归档 / restore：
  - 复用 session `time.archived`；`team` 工具新增 `op: "archive" | "restore"`
  - archive 前检查该成员名下未完成任务（按 session id / 名称 / job title 匹配 owner），存在则失败并要求先转交或释放
  - archive 会停止运行中的成员并从默认 `team status` 隐藏，保留 session/记忆/transcript/任务记录
  - restore 清除归档标记并输出归档间隔；`team status` 重新显示
  - 顺带修复 `SessionProjector`：`time.archived` 清除时写入 `null`，避免 restore 后仍保持归档

### 9.4 第三层：artifact 作者独占与版本历史

- 表 `team_artifact` 与 `team_artifact_version`（迁移 `20261216090000_team_artifacts` + `schema.gen.ts` 同步）；`TeamArtifact` 服务位于 `packages/opencode/src/session/team-artifact.ts`
- 新增 `artifact` 工具：`create` / `publish` / `retract` / `get` / `list` / `versions`
- 创建即发布版本 1；版本内容不可变，`get` 可指定历史版本；`versions` 列出全部版本
- 作者独占：只有创建 artifact 的 `authorSessionID` 可发布新版本或撤回；其他成员只能创建引用原 artifact 版本的衍生 artifact（`derived_from` 校验目标 artifact 与版本存在）
- 撤回为 artifact 级声明（保留 `retracted_at` / `retracted_reason` 与全部历史版本）；撤回后作者不能继续发布新版本
- 删除 root session 时清理 artifact 与版本记录；`team.artifact` 埋点计入报告

### 9.5 第四层：被动状态与归档路由保护

- `team status` 的 last activity 跳过 `step-start` / `step-finish`，向最近 5 条消息回找有意义的 text/tool/reasoning 等活动，避免 `step-finish` 覆盖真实工作活动
- 无活动 part 的运行中成员显示 `activity=starting`，`quiet` 使用 job.started_at / session updated 兜底，不再出现 `activity=- quiet=-`
- `tokens` 明确为 input+output+reasoning（不含 cache），新增 `cache_tokens` 单独显示 cache read/write，避免把 cache 计入累计 token 误判循环
- 归档保护：`agent_send` 拒绝归档 sender/target；`task` / `dispatch` 拒绝恢复 task_id 指向的归档 session；其余现有 `agent_send` 通信语义保持不变

### 9.6 尚未实现

- 成员间横向 output 限制（本轮只补归档路由保护，现有 `agent_send` 语义不重写）
- 结构化 blocker/progress 协议（当前明确不强制）

### 9.7 验证

- `packages/opencode`: `bun run typecheck`
- 新增测试：`test/session/memory-view.test.ts`、`test/session/team-experiment.test.ts`、`test/session/team-task.test.ts`、`test/session/team-artifact.test.ts`
- 集成测试：`test/tool/task.test.ts`、`test/tool/dispatch.test.ts`（curated memory 注入、歧义失败不创建子会话、埋点日志、members metadata）
- 团队工具测试：`test/tool/team.test.ts`（archive 阻塞/隐藏/restore、`team_task` 工具 create/update/list/get、activity/heartbeat/cache_tokens）
- artifact 工具测试：`test/tool/artifact.test.ts`（作者独占发布/撤回、历史版本读取、衍生 artifact、非作者失败）
- 归档路由测试：`test/tool/agent-send.test.ts`、`test/tool/task.test.ts`、`test/tool/dispatch.test.ts` 拒绝归档 sender/target 与归档 member resume
- task JSON schema snapshot 已更新；`read` schema snapshot 的既有 `confirm` 不一致不属于本实验修改

### 9.8 真实试用反馈修复（2026-12-16）

- 后台 `dispatch` 的 watcher / watchdog / completion 通知 / 父会话 enqueue 改为 detached fiber，不再依赖工具 scope 生命周期；父通知 enqueue 失败时重试 2 次后保留 mailbox queued，供下次 drain。新增测试覆盖“工具 scope 关闭后成员才完成仍收到 team_update”。
- `team status` 默认只列 active（running）成员，`all: true` 才包含已完成/空闲成员；header 增加 `hidden` 计数，避免历史成员列表累积；`session_id` detail 仍可单独查看。
- `team_task` 的 owner 必须是当前成员 session id 或成员名称（title / subagent name / description），自动规范化为 session id；未知/歧义 owner 直接拒绝。
- dispatch 成员生命周期与任务板最小联动：成员成功完成时自动将名下未完成任务标为 completed 并补默认 evidence；失败/取消时释放 owner 并将任务退回 pending；`team.board` 埋点 action=`auto`。
- Windows 子进程管道卡死修复：`CrossSpawnSpawner` 在子进程 `exit` 后给正常 stdout 排空 300ms grace，再以 exit code 结算，避免 Gradle/Kotlin daemon 继承 stdout 导致 bash 工具长时间不返回；正常 `close` 仍优先。
- Windows Gradle 专项优化：shell 工具自动识别 Gradle 命令（`gradle`/`gradlew`/`.bat`）并在未显式指定 `--daemon`/`--no-daemon` 时注入 `GRADLE_OPTS=-Dorg.gradle.daemon=false`；shell prompt 在 Windows 下提示使用 `--console=plain` 及大输出重定向到文件。
- `agent_send` 文档明确：steer 不会中断当前阻塞工具调用，真正卡死需 `team stop` / 终止进程。
- 第二轮真实反馈改进：`dispatch` 描述补充最小示例（明确 `agent` 不是 `subagent_type`、raw JSON 换行转义）、blackboard 约定键、预算与收敛验证指引；**端口/模拟器/临时目录等共享资源坚持由 lead 手动分配，不做自动端口分配器或成员沙箱**；`<team_update>` 改为头尾同时保留 + 截断标记；`team status` 行与 detail 增加当前/最后工具输入的截断摘要（如 shell 命令）；成员 prompt 强调把关键结论写入约定 blackboard key 并更新 `team_task`。
- LLM/PowerShell 兼容性改进（2026-12-18）：本地 DB 统计 `bash` 工具调用 42,323 次，非零退出 4,074（9.63%），其中 PowerShell 语言/引号/互操作核心失败 509（12.49% 非零）；status=error 25 条均非 PS 语法错误。已加强 PS 5.1/7 prompt guardrails，并新增 quote/here-string 感知的 `powershell51Incompatibilities` 预检（在权限/执行前拒绝高置信度 bash 语法，不自动改写）；详见 `docs/tools-and-permissions.md` 4.2。
- 后台等待修复（2026-12-21）：真实会话在 `mode=background` dispatch 后用 shell `Start-Sleep` 60/90/90/60s + `team status` 轮询；原因是 `dispatch.txt` 最小示例误用 `background`、无等待原语且背景通知只在下一回合入队。已将示例改为默认 `join` 并明确禁止 sleep 轮询；`team` 新增 `op=wait`（`timeout_ms` 默认 60s、最大 600s，可按 `session_id` 等单个后代），内部直接 `BackgroundJob.wait`，返回成员最终状态与详情。
