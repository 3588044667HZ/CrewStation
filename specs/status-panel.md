# 全局状态面板（Global Status Panel）Spec

## 1. 目标

为人类调试和代码审查提供一个统一的、只读优先的**全局运行时状态面板**，集中回答：

- 当前 GUI / server / 构建是否一致、是否健康？
- 配置、数据目录、数据库和日志实际在哪里？
- 哪些 provider、MCP、LSP、semantic、插件加载失败？
- 全局运行时硬限制当前是什么？
- 需要导出哪些诊断信息给维护者？

面板只描述 server 级和安装级状态，不绑定任何当前对话、当前 session 或单个 agent 的运行数据。

## 2. 非目标

- 不做多用户、RBAC、远程管理。
- 不在首版提供重启、dispose、改配置、停止服务的快捷操作。
- 不显示 API key、token、密码、MCP Authorization header。
- 不读取或展示会话消息内容、prompt、tool 调用记录。
- 不显示当前 session 的 model、variant、token、context、finish reason、权限请求。
- 不显示 Agent Teams 子会话、mailbox、blackboard、后台任务。
- 不承诺绕过模型/provider 的真实上限；Boost 只覆盖可覆盖的运行时安全限制。

## 3. 入口与形态

| 项 | 规格 |
| --- | --- |
| 入口 | `Settings → Developer → Status`；命令面板 `Open global status`；快捷键 `mod+shift+d` |
| 默认可见性 | 首版在 Settings 中始终可见；标题栏抽屉尚未实现 |
| 桌面 | Settings 内全宽面板（抽屉为后续） |
| 移动端 | Settings 内全宽面板 |
| 顶部操作 | 刷新、复制 JSON 快照、桌面端导出日志 |
| 首版权限 | 只读；导出/复制允许 |

## 4. 信息架构

```text
Global Status
├─ Overview       构建、版本、server、平台、健康
├─ Providers      provider 目录、认证、模型数量、全局默认
├─ Services       MCP / LSP / Semantic / Project Map / Plugins / Skills
├─ Storage        配置路径、数据/缓存/DB、迁移、告警
├─ Diagnostics    全局错误、日志、DebugBar、导出
└─ Boost          Settings → Developer → Boost（已实现）
```

不设 Session / Conversation / Teams tab。

## 5. 各 Tab 规格

### 5.1 Overview

| 字段 | 来源 | 说明 |
| --- | --- | --- |
| GUI Build | Web/Desktop build define | 当前客户端构建 |
| Server Build | `/global/health` | server 构建 |
| Build Match | 对比两端 | 不一致时红色警告 |
| Version / Channel / Build Time | health / platform | 版本与构建时间 |
| Platform / OS | platform | web/desktop、Windows/macOS/Linux |
| Server URL | server connection | 只显示 URL |
| Auth Type | server connection | `token` / `basic` / `none`，不显示凭据 |
| Health | `/global/health` | 健康状态；latency/uptime 为后续 |
| Global Defaults | global config | 默认 model / small_model，仅配置值 |
| Warnings | 本地计算 | build mismatch、无项目目录、远程明文 HTTP |

### 5.2 Providers

| 字段 | 说明 |
| --- | --- |
| Catalog | 当前加载的 provider 数量与模型总数 |
| Configured | `crewstation.json(c)` 中配置的 provider 数 |
| Authenticated | 已配置凭据的 provider 数（不显示凭据） |
| Model Counts | 每个 provider 的模型数 |
| Default Model | 全局默认 provider/model |
| Small Model | 全局 small_model |
| Errors | provider 初始化、catalog 拉取、凭据解析失败摘要（后续） |

不显示当前 session 选择的 model、agent 或 variant。

### 5.3 Services

| 区块 | 字段 |
| --- | --- |
| MCP | name、status、error（tool count/latency/timeout 为后续） |
| MCP Resources | 后续 |
| LSP | name、status、root |
| Semantic | status、phase、progress、current、error |
| Project Map | 通过 semantic phase/progress 展示 |
| Plugins | 全局配置中的 plugin 列表（Skills 为后续） |

状态必须能区分：

- 配置存在但 disabled
- 配置存在但未连接/失败
- 已连接但工具列表为空
- OAuth / auth 需要用户操作

### 5.4 Storage

| 字段 | 说明 |
| --- | --- |
| Config | 全局配置目录 |
| Project Directory / Worktree | 当前项目路径 |
| State / Home | 实际目录 |
| Database | 状态目录提示（大小/数量统计为后续） |
| Migrations | 后续 |
| Logs | 桌面端导出入口；路径明细为后续 |
| Warnings | build mismatch、无项目目录、远程明文 HTTP |
| Open Directory | config/state/home/project 目录 |

数据库统计只做聚合，不列出单个 session。

### 5.5 Diagnostics

| 字段 | 说明 |
| --- | --- |
| Recent Errors | 当前服务资源错误与初始化错误摘要 |
| Logs | 桌面端导出日志；路径明细为后续 |
| Performance | DebugBar：FPS、INP、CLS、long task、memory |
| Event Stream | server SSE 连接状态、最近事件时间 |
| Export | 复制 JSON 快照、导出日志（desktop）；ZIP 为后续 |

不展示事件正文、消息正文或单个 session 的事件历史。

## 6. Boost（已实现）

Boost 属于全局配置，不属于状态面板的会话视图；入口在 `Settings → Developer → Boost`。

### 6.1 配置

```jsonc
{
  "experimental": {
    "boost": {
      "enabled": true,
      "output_tokens": 64000,
      "output_headroom_tokens": 8000,
      "context_multiplier": 1.5,
      "context_max_chars": 240000,
      "tool_output_multiplier": 2,
      "compaction_reserve_tokens": 32000,
      "preserve_recent_tokens": 30000
    }
  }
}
```

### 6.2 预设

| 预设 | output | headroom | context | tool | reserve | preserve |
| --- | --- | --- | --- | --- | --- | --- |
| Safe | 32k | 0 | 1x / 160k | 1x | 20k | 15k |
| Boost | 64k | 8k | 1.5x / 240k | 2x | 32k | 15k |
| Max | 128k | 16k | 2x / 320k | 4x | 48k | 30k |

### 6.3 生效点

| 限制 | 文件 |
| --- | --- |
| 输出预算 | `packages/opencode/src/provider/transform.ts` |
| system/context 预算 | `packages/opencode/src/session/context-budget.ts` |
| 通用 tool output | `packages/opencode/src/tool/truncate.ts` |
| read 上限 | `packages/opencode/src/tool/read.ts` |
| compaction 预留 | `packages/opencode/src/session/overflow.ts` |
| 压缩后保留最近 tokens | `packages/opencode/src/session/compaction.ts` |
| 配置 schema | `packages/core/src/v1/config/boost.ts` |
| UI | `packages/app/src/components/settings-v2/boost.tsx` |
| 状态面板 | `packages/app/src/components/settings-v2/status.tsx` |

### 6.4 约束

- 输出值仍被 `min(requested, model.limit.output)` 限制。
- 上下文仍受模型 context window 限制。
- 认证、权限 deny、provider 真实上限、SQLite/HTTP body、semantic 授权边界不参与 Boost。
- `enabled=false` 时所有 boost 字段必须被忽略。
- 首版只写全局配置；项目级/会话级 scope 为后续工作。
- `output_headroom_tokens` 是额外输出预算，不保证所有 provider 都能把 reasoning 与正文分开；它主要用于降低 reasoning 吃满整轮的风险。

## 7. 隐私与安全

- 不显示 token、密码、API key、Authorization header。
- 不读取或展示会话消息、prompt、tool 调用内容。
- 数据库只显示聚合统计，不显示 session/message 明细。
- 导出日志前做 redaction。
- 首版只读；危险操作不提供。
- 首版通过 Settings → Developer 入口显示；不对普通会话暴露。

## 8. 数据来源

| 数据 | 来源 |
| --- | --- |
| Build / health / device | `/global/health` |
| Config | `sdk.config.get()` / global config |
| Paths | `/path` |
| Provider / model | `/provider` |
| MCP / LSP | active directory 的 `/mcp`、`/lsp` |
| Semantic | `/semantic/status`、`/semantic/logs` |
| Global errors | service query errors + init error |
| Performance | `DebugBar` 本地 PerformanceObserver |
| Build mismatch | GUI build define vs server health build |

不读取 session routes、permission routes 或团队会话数据。

## 9. 当前实现状态

| 能力 | 状态 |
| --- | --- |
| Boost 配置 schema | 已实现 |
| Boost server 生效点 | 已实现 |
| Settings → Developer → Boost UI | 已实现 |
| 全局配置写入 | 已实现 |
| Settings → Developer → Status UI | 已实现：Overview / Providers / Services / Storage / Diagnostics（本 spec 的后续字段除外） |
| 状态面板命令 `mod+shift+d` | 已实现 |
| 项目级/会话级 Boost scope | 未实现 |

## 10. 验收标准

- 面板只出现全局数据，不出现当前 session、消息、token 用量、finish reason、权限请求或团队成员。
- `Settings → Developer → Status` 可打开 5 个只读 tab。
- 命令面板可打开状态面板，快捷键与命令注册成功。
- `bun typecheck`：`core`、`opencode`、`app` 通过。
- `bun run check:v1-boundary` 通过。
- Boost 配置写入测试通过。
- Boost 输出/context 单元测试通过。
- `read` / `truncate` 行为在默认值下不变。
- 不显示任何凭据或会话内容。
- 构建标记 GUI/server 一致。
- 移动端可打开 Settings 的 Status / Boost 页。

## 11. 后续

1. 增加标题栏抽屉、latency/uptime、DB 聚合统计、ZIP 导出。
2. 增加项目级/会话级 Boost scope。
3. 增加配置 diff、provider fallback 历史、完整全局事件流。
4. 为 `read` 的 Windows 路径测试补齐环境兼容。
