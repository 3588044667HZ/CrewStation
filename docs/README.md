# CrewStation 源码审查文档

这组文档面向人类代码审查者，目标不是介绍产品功能，而是回答三个问题：

1. 代码在哪里？
2. 运行时怎么串起来？
3. 哪些地方最值得先审、最容易出错？

当前快照：

- 分支：`context-reconciliation`
- HEAD：`f5fef39`
- 日期：2026-12-06
- 最新构建：`261206-1308-f5fef39-dirty`
- 形态：独立维护的 OpenCode 分支，app/server 为 V1-only

## 阅读顺序

| 顺序 | 文档 | 用途 |
| --- | --- | --- |
| 1 | [source-map.md](source-map.md) | 包、目录、入口、关键文件和工具的总地图 |
| 2 | [runtime-flows.md](runtime-flows.md) | CLI/桌面/服务端、session、事件、权限、provider、agent teams 的运行时链路 |
| 3 | [http-api.md](http-api.md) | HTTP API、路由分组、middleware、SSE、新增 endpoint 流程 |
| 4 | [session-and-events.md](session-and-events.md) | Session 运行时、事件溯源、数据库表、compaction、context budget |
| 5 | [agent-teams.md](agent-teams.md) | dispatch/team/agent_send/blackboard、BackgroundJob、watchdog、UI |
| 6 | [tools-and-permissions.md](tools-and-permissions.md) | Tool 注册/可见性、MCP、语义工具、权限评估与 auto_approve |
| 7 | [clients-and-desktop.md](clients-and-desktop.md) | Web/session-ui/ui/desktop/TUI、sidecar、LAN、WSL、updater |
| 8 | [semantic-engine.md](semantic-engine.md) | JetBrains 语义引擎、IDE 发现、索引、project_map、授权边界 |
| 9 | [configuration-and-storage.md](configuration-and-storage.md) | CrewStation 配置、数据目录、数据库、auth、backup 和迁移 |
| 10 | [build-and-testing.md](build-and-testing.md) | 构建/打包/部署、Build ID、BUILD.md、测试命令与已知失败 |
| 11 | [model-catalog.md](model-catalog.md) | 构建期模型快照来源、声明式 hooks、manifest 与 Catalog 验证 |
| 12 | [review-guide.md](review-guide.md) | 审查顺序、风险清单、当前已知问题和近期提交审查点 |

## 快速开始

```powershell
cd F:\crewstation

# 类型检查（必须从包目录运行）
cd packages\core; bun typecheck
cd ..\opencode; bun typecheck
cd ..\app; bun typecheck

# V1 边界检查
bun run check:v1-boundary

# 本地构建（GUI + server + Web UI + semantic）
bun run build:local

# 只打包已有产物
bun run build:desk
```

测试不要从仓库根运行；从具体包目录运行，例如：

```powershell
cd F:\crewstation\packages\opencode
bun test test/semantic
bun test test/permission
```

## 文档约定

- 路径默认相对仓库根目录。
- “当前”指 `f5fef39` 这个快照，不保证对后续提交永远成立。
- 代码阅读得到的行为与设计意图分开表述；不确定的地方标记为“待确认”。
- 根目录 `README.md` 仍含旧 OpenCode 名称（`.opencode` / `opencode.json`）的描述，配置路径以本目录和代码为准。
- 不要在文档中写入 token、密码、备份凭据或本机私密路径内容。
