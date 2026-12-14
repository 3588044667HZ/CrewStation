# 代码审查指南

## 1. 当前快照

| 项 | 值 |
| --- | --- |
| 分支 | `context-reconciliation` |
| HEAD | `f5fef39 feat: finalize standalone CrewStation configuration and policies` |
| 构建标记 | `261205-1050-ef9d9e6-dirty`（早于最终提交，运行时验证前应重建） |
| 远端 | `origin` = `F:\opencode-source`；`crewstation` = GitHub CrewStation |
| V1 边界 | `bun run check:v1-boundary` 通过 |

## 2. 推荐审查顺序

1. **配置与路径**：`core/identity.ts`、`core/global.ts`、`opencode/config/config.ts`、`paths.ts`。
2. **权限**：`opencode/permission/index.ts`、`schema/v1/permission.ts`、`app/context/permission.tsx`。
3. **Session 运行时**：`session/prompt.ts`、`processor.ts`、`run-state.ts`、`session/llm.ts`。
4. **Tool 可见性与执行**：`tool/registry.ts`、`session/tools.ts`、`tool/tool.ts`。
5. **Provider/catalog**：`provider/provider.ts`、`core/models-dev.ts`、`core/catalog.ts`。
6. **持久化/事件**：`core/event.ts`、`core/session/projector.ts`、`session/session.ts`。
7. **Agent Teams**：`tool/dispatch.ts`、`team.ts`、`session/mailbox.ts`、`session/blackboard.ts`。
8. **Semantic**：`semantic/manager.ts`、`semantic-server/ProjectMapService.java`、`IndexMonitor.java`。
9. **UI/Desktop**：`app/src/app.tsx`、`context/server-sync.tsx`、`desktop/src/main/*`。
10. **构建/发布**：`script/build-local.ts`、`build-desktop.ts`、`build-server.ts`、`deploy-headless.ts`。

## 3. 命令

```powershell
cd F:\crewstation

# 类型检查（从包目录，不在根跑）
cd packages\core; bun typecheck
cd ..\opencode; bun typecheck
cd ..\app; bun typecheck

# V1 边界
bun run check:v1-boundary

# 目标测试
cd packages\opencode
bun test test/permission
bun test test/semantic
bun test test/session
bun test test/tool

# 构建/打包
bun run build:local
bun run build:local --package
bun run build:desk

# 数据库迁移
bun run migrate:db --help
```

不要从仓库根运行 `bun test`；根脚本会主动拒绝。

## 4. 高风险不变量

### 4.1 V1-only

- app/server 不使用 `/api`、`@opencode-ai/client`、`@opencode-ai/protocol`、`sdk-next` 或双协议 fallback。
- 新增 API 必须走现有 `HttpApi` 路由和 V1 client。
- `check:v1-boundary` 不扫 TUI；TUI 若新增 V2 引用需要人工检查。

### 4.2 事件溯源

- session/message/part 的写路径应经 `SessionV1.Event.*` + projector。
- 不要在业务代码直接写 `SessionTable`/`MessageTable`/`PartTable`。
- projector 遇到重复 `session.created`、缺失 sequence、revert boundary 缺失会 die，import/replay 必须保证 seq/aggregate 一致。
- V1 `session/message/part` 与 V2 `SessionStore/session_message` 并存；排查“消息没写”先确认走的是哪套。

### 4.3 目录隔离

- 需要 per-directory 状态的服务必须走 `InstanceState`。
- 新增全局可变状态会破坏多目录/多 workspace 隔离。
- permission、provider、session、tool、runner 都是 directory-scoped。

### 4.4 权限

- 显式 `deny` 优先，`always` 不能覆盖后续 deny。
- `auto_approve` 只处理 `ask`，不能绕过 deny。
- scope 优先级：session -> directory -> global；session `false` 压过 directory/global `true`。
- pending 是进程内状态；重启/instance dispose 会丢失。
- 新增权限 key 时同步 schema、默认规则、UI 和测试。

### 4.5 配置

- 只读 `crewstation.json(c)` / `.crewstation`。
- 不得静默回退旧项目配置。
- 全局 config 根固定为 `~/.config/crewstation`。
- 目录 merge 顺序、`Config.update` 写路径存在待确认问题，见下。

### 4.6 数据库

- 只打开 `crewstation*.db`。
- 旧 `opencode*.db` 必须显式 `migrate:db`，不能自动回退。
- 切换 build channel 可能切换 DB 文件；确认部署命令和运行时 channel 一致。
- 迁移是 `VACUUM INTO` 快照；旧库只读、目标不可已存在。

### 4.7 单用户认证

- token 等同 owner 凭证，按密码级保护，可撤销。
- 远程访问优先 Tailscale/HTTPS；不要公网裸奔。
- 不要引入多用户、RBAC、scope 或设备 ACL 作为默认模型。
- `server-auth.json` 不在 backup 源中。

### 4.8 语义引擎授权

- IDE 发现只回答“装在哪”，不读取授权状态。
- 不捆绑/下载/修改 JetBrains 软件、插件或许可材料。
- 看到 license 检测/激活/绕过逻辑直接拒绝。

## 5. 当前已知/待确认问题

### 5.1 Semantic project_map 冷启动（已改进）

原行为：

- `09:13:55` semantic engine ready。
- `09:14:08` 首次 project_map 触发全量构建。
- `09:15:39` 构建完成，约 91.8s，706 modules / 6662 files。
- 构建期间工具返回 `project_map building 10%`；进度只有 0.1/0.9 两个点。

已实施：

- `ProjectMapService` 增加 walk/entries/dependencies/render 阶段进度，并在 building 结果返回 `phase`。
- `semantic/manager.ts` 在 project map building 时设置 `phase=project_map[:stage]`，发布 `semantic.indexing`，UI warmup bar 显示 project map 构建进度。
- `tool/project-map.ts` 在 building 时每 2 秒轮询，最多等待 120 秒，通常在 91 秒首轮构建后直接返回完整地图。
- 未做自动预热；仍是按需构建。

审查重点：phase 清理、轮询生命周期、工具等待上限、UI 是否在完成后隐藏进度条。

### 5.2 配置目录优先级

`opencode/config/paths.ts`：

- 文件搜索做了 `toReversed()`，近者最后合并。
- 目录搜索没有反转，last-wins 会让祖先或 `~/.crewstation` 覆盖更近的项目目录。

待确认：这是有意为之还是遗漏。若是前者，需要文档明确；若是后者，需要修复并补测试。

### 5.3 `Config.update` 写路径

`config/config.ts` 的 `update` 写入 `<project>/config.json`，但项目发现只读 `crewstation.json(c)`。PATCH `/config` 后 dispose 实例也不会重新加载该文件。需要确认是废弃路径还是漏改。

### 5.4 MCP 工具可见性

`session/tools.ts` 先构建 `catalog.active`，再追加 MCP 工具，最后用 `activeToolIDs` 过滤。动态 MCP 工具名可能不在 `catalog.active` 或 `activated` 中，存在被 `visibleToolNames` 过滤的风险。需要用启用 MCP server 的会话验证；如果确认，这是回归。

### 5.5 Processor 重试状态

`session/processor.ts` 的 `Effect.retry` 每次尝试只重置 `currentText`/`reasoningMap`/`sawVisibleContent`；已写入的 partial part、snapshot、toolcalls 不会在重试间清理。部分流失败后重试可能产生重复 part。需要针对性测试。

### 5.6 SSE 无界队列

`/event` 和 `/global/event` 每个订阅者一个无界 Queue，慢客户端可能造成内存增长，没有背压。审查长连接/大批量事件时需要评估。

### 5.7 Session.diff stub

`session/session.ts` 的 `diff` 返回 `[]`；实际 diff 在 `SessionSummary.diff`/`computeDiff`。调用方容易用错。

### 5.8 BUILD.md 模板乱码

`script/build-server.ts` 的 BUILD.md 行模板含 U+FFFD replacement 字符，后续追加可能写入乱码。

### 5.9 构建产物陈旧

当前 `.build.json` 仍是 `261205-1050-ef9d9e6-dirty`，HEAD 已是 `f5fef39`。按仓库自己的 build-marker 规则，产物陈旧；运行时复现前先 `bun run build:local --package`。

### 5.10 已知测试失败

`packages/opencode/test/agent/agent.test.ts`：

```text
agent > project reference directories are allowed for external_directory
```

现象：core config plugin 在该测试环境只看到全局配置，看不到项目配置。判断与配置命名切换不直接相关，但尚未修复。

### 5.11 i18n parity

packages/app/src/i18n/parity.test.ts 当前仍失败：多个 locale 缺少既有的 semantic/agent-teams 文案 key（约 109 个）。本次 semantic.warmup.projectMap 已补到全部 locale，未新增缺失 key；该失败属于已有翻译债。

### 5.12 Boost 覆盖

experimental.boost 是显式 opt-in 的运行时覆盖：输出预算/正文预留、上下文倍率、工具输出倍率、压缩预留与保留 tokens。它仍受模型输出上限、上下文窗口、权限与认证边界约束。审查时确认 enabled=false 时所有覆盖都失效，且 server 端 clamp 生效。

### 5.13 全局状态面板

`Settings → Developer → Status` 只读取全局运行时状态：build/health、provider catalog、活动目录服务、路径/Boost、诊断。禁止加入当前 session、消息、token、权限、finish reason 或团队成员字段。实现入口见 `packages/app/src/components/settings-v2/status.tsx`，设计见 `specs/status-panel.md`。

## 6. 近期提交审查地图

`f5fef39` 的主要变更面：

| 区域 | 关键文件 | 审查点 |
| --- | --- | --- |
| 配置独立 | `core/identity.ts`、`core/global.ts`、`opencode/config/config.ts`、`paths.ts` | 是否仍有旧配置回退；目录优先级；`Config.update` |
| 权限 | `permission/index.ts`、`core/v1/config/config.ts`、`schema/v1/permission.ts`、`app/context/permission.tsx` | deny 优先、auto_approve scope、pending 重评估、lineage |
| Provider | `provider/provider.ts`、`core/models-dev.ts`、`app/dialog-connect-provider.tsx` | revision 重建、catalog 刷新、不再 materialize |
| 模型快照 | `opencode/script/generate.ts`、`test/tool/fixtures/models-api.json` | snapshot 优先级、proxy、DeepSeek 能力 |
| 构建 | `script/build-local.ts`、`build-desktop.ts`、`build-server.ts` | Build ID、state、freshness、CLI 资源 |
| 项目记忆 | `session/project-memory.ts`、`session/instruction.ts` | `.crewstation/memory.md`、不覆盖已有文件 |
| 测试 | permission/config/provider/agent | 新增覆盖与已知失败 |

## 7. 审查完成标准

- [ ] `bun typecheck` 在受影响包通过。
- [ ] `bun run check:v1-boundary` 通过。
- [ ] 新增/修改行为有对应测试，且测试从包目录运行。
- [ ] 没有新增旧配置读取、旧 DB 自动回退或 V2 运行时引用。
- [ ] 权限、配置、数据库、auth 变更没有绕过既有不变量。
- [ ] 构建产物与 HEAD 一致，BUILD.md 标记可追溯。
- [ ] 文档、README、spec 中的路径/名称与实际代码一致，或明确标记为历史说明。
- [ ] 没有把密钥、token、密码写入源码、文档、日志或提交。
