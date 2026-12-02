# Project Memory

<!-- 手工维护的长期纪律。OpenCode 不会覆盖此文件。 -->

## 沟通

- 默认使用中文回复；代码注释用中文，标识符和技术术语保留英文。
- 默认简洁直接；涉及设计取舍、迁移影响或风险时展开说明。
- 未明确要求时，不自动提交、不推送、不创建 PR。

## 模型

- 使用单一强 reasoning 模型；禁止按任务分层、路由或静默降级到弱模型。
- `Max` 表示该模型最高推理预算，不是切换到另一个模型。
- 简单问答可使用 DeepSeek 网页；编码任务不因此自动降级。

## 产品与架构

- 目标是 server-first：无头工作站常驻 OpenCode server，系统浏览器访问 GUI；Desktop 可选。
- 轻薄本通过 MCP over Tailscale 暴露客户端工具；server 名用 `laptop`，工具自动形成 `laptop_*` 前缀；工作站本地内置工具仍是 `shell`。
- 远程通用 shell 是主能力，首选 `DesktopCommanderMCP + supergateway + tailscale serve`；adb 等设备命令通过通用 shell 执行，不做 adb 专用工具。只有需要持久 PTY/流式 I/O 的交互式终端才考虑独立终端能力。
- 远程 MCP 只允许 Tailscale/TLS/token 访问，禁止公网裸奔；危险命令必须确认并审计。
- MCP 工具只操作 `opencode.json` 中已配置的 server，不新增 server，不执行模型提供的任意 URL/命令；启动宿主应用由模型调用现有 `shell` 工具完成。
- 安装保持解压即用；开机自启默认关闭；权限模型保持现状，不新增 MCP 权限 key。
- 自动项目记忆只做确定性生成，不调用模型；不覆盖已有 `AGENTS.md`/`CLAUDE.md`/`CONTEXT.md`。

- 服务端认证采用单用户全权模型：不引入多用户、RBAC、scope 或设备 ACL；token 等同 owner 凭证，必须按密码级保护、可撤销，并优先走 Tailscale/HTTPS。

## 工程

- 不直接 merge upstream；保持源码可控，改动以可审查的小步提交为主。
- 测试从包目录运行，不在仓库根运行；类型检查使用 `bun typecheck`。
- 遵循仓库现有代码风格和构建方式；提交使用 conventional commits。
- 代码变更后按需更新 `BUILD.md` 构建标记。
- 不把密钥、密码、token 或部署凭据写入 memory、源码或提交历史。

## 文档站（备忘）

- 目标：为本地独立维护版做类似 doc 站点的文档站，覆盖编译/打包方式与完整使用手册。
- 优先评估复用 `packages/web`（Astro + Starlight），不急于引入新的文档框架。
- 内容至少包括：环境准备、源码构建、桌面/CLI/server 打包、安装、首次启动、provider/model、会话与工具、Agent Teams、MCP、语义引擎、LAN/Tailscale、故障排查、更新与独立维护策略。
- 待定：独立 `packages/docs` 还是在 `packages/web` 内增加本地文档；中文/英文双语；部署为静态站点还是随 server 提供。
- 当前暂缓，等功能基本稳定后再写文档。

## 暂停事项

- Android 客户端自 2026-11-19 起暂停，除非用户明确要求恢复，否则不继续开发、构建或修改。
- 独立工程：`F:\opencode-android`；目标是本地打包 OpenCode Web UI、多 LAN server profile、版本不匹配时加载服务器自带 UI。
- 当前只到 debug APK/README 原型阶段；未真机验证、未提交。审计仍存在远程 UI 认证白屏、`/index.html` 路由丢参、reload 后 shell 配置丢失等高危问题。
- 架构结论：server、LAN、desktop 继续留在 monorepo；desktop 作为薄壳复用 server；Android 独立；暂不拆成三个源码仓库。
## 备忘（暂缓）

- 此前自动批准权限由 UI renderer 受理：`packages/app/src/context/permission.tsx` 监听 `permission.asked` 后回复；server 端 `packages/opencode/src/permission/index.ts` 的 `Permission.ask` 只挂起 `Deferred` 等待回复。RDP 断开或 renderer 挂起时自动批准不会执行，server 会无限等待。
- 2026-12-01 的 VR 会话已复现：宿主机未关机，renderer 日志 23:11–07:13 空白，权限 ask 直到 UI 恢复后才自动回复，任务停滞约 8 小时。
- `settings.permissions.autoApprove` 目前只有读写、没有消费方；实际生效的是 renderer 的 `permission.autoAccept`。
- 已加 `auto_approve` 全局配置：server 端 `Permission.ask` 对 `ask` 直接放行，显式 `deny` 仍优先；UI 全局自动接受会同步该配置并持久化。目录/单会话自动接受仍是 UI 侧机制。

- V1 本地打包必须包含 models.dev 快照；`packages/opencode/script/generate.ts` 在未配置 catalog 源时会回退到 `packages/opencode/test/tool/fixtures/models-api.json`。缺失快照会导致内置 provider 目录为空，只剩 `opencode.json` 中的自定义 provider。
- Provider 原则：catalog 只作参考；连接/设置 provider 时把 catalog 模型复制成完整配置副本；完整配置 provider 的模型以配置为准，不再把 catalog 模型当作官方模型。V1 本地打包需包含 models.dev 快照。

## V2 ?????2026-12-01?

- ??? `packages/cli`?`packages/client`?`packages/protocol`?`packages/sdk-next`?V1 server ???? `/api`?app/session-ui ?? `@opencode-ai/client` ???????core ?? V2 session/runner/tools?
- `packages/tui` ? `@opencode-ai/plugin/v2` ??? legacy SDK ? `v2` ??????????? V1????? SDK ?????????
- ?? V1 desktop ???`261201-1647-e1f1cf5-dirty`??? `/global/health`?`/provider` ???`deepseek`/`deepseek-2` ???`/api/health` ?? SPA HTML??? V2 API?

- ???????????? provider ???????? 6 ???????????? provider ??????????????????????`261201-1647-e1f1cf5-dirty` ?? deepseek/deepseek-2 ????

- ??????`PromptSection` ? `static/session/turn` ??????????`ContextBudget` ???????? 15%??? 160k ????provider/agent base prompt???? section?user.system ?????

- ?????`show_image` ?? deferred??? `fallback_option_direct` ??? deferred ???`prepareStep` ?????? step ???`SessionTools.activeToolIDs` ??? visible ?????? hidden ????

- Home ???????? V2 `/api/session`???? legacy `experimental.session.list()`?`/experimental/session`???????roots?archived?????????? 5 ?????????????????

- V2 ??????????? V1?`/backup/status|run|snapshots|configure`?`/reference`?app settings ???????? V1 fetch adapter??? `check:v1-boundary` ?? `client.v2`?`sdk.v2`?`/api/`?`@opencode-ai/client|protocol` ???
- Desktop 构建命令分层：`build:desktop` / `build:local --package` 只产出 `win-unpacked`；NSIS 安装版统一用 `build:installer`，安装能力保留。
