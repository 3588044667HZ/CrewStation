# 配置、数据与数据库

本文描述当前快照下的 CrewStation 配置和持久化规则。核心结论：

- **配置**已经切换到 CrewStation 命名，不再读取旧 `opencode.json(c)` / `.opencode`。
- **数据目录**仍保留旧 OpenCode 目录 fallback，以兼容已有安装。
- **数据库**只打开 `crewstation*.db`，旧 `opencode*.db` 需要显式迁移。

## 1. 名称与环境变量

`packages/core/src/identity.ts`：

```ts
configFiles           = ["crewstation.json", "crewstation.jsonc"]
globalConfigFiles     = ["crewstation.json", "crewstation.jsonc"]
configSearchFiles     = ["crewstation.jsonc", "crewstation.json"]
configDirectories     = [".crewstation"]
```

环境变量：

- `CREWSTATION_*` 优先。
- `OPENCODE_*` 作为 legacy 回退。
- 例如 `CREWSTATION_SERVER_PASSWORD` 覆盖 `OPENCODE_SERVER_PASSWORD`。

## 2. 全局路径

`packages/core/src/global.ts`：

| 路径 | 规则 |
| --- | --- |
| `config` | 固定 `<xdgConfig>/crewstation`，不回退旧目录 |
| `data` | 存在 `<xdgData>/crewstation` 则用它；否则存在 `<xdgData>/opencode` 则复用；否则新建 `crewstation` |
| `cache` | 同上，按目录独立判断 |
| `state` | 同上 |
| `tmp` | 同上，基于 `os.tmpdir()` |
| `bin` | `<cache>/bin` |
| `log` | `<data>/log` |
| `repos` | `<data>/repos` |

Windows 上 `xdg-basedir` 通常解析到：

- config：`C:\Users\<user>\.config\crewstation`
- data：`C:\Users\<user>\.local\share\crewstation` 或 legacy `opencode`
- state：`C:\Users\<user>\.local\state\crewstation` 或 legacy `opencode`
- cache：`C:\Users\<user>\.cache\crewstation` 或 legacy `opencode`

Desktop 会把 `XDG_STATE_HOME` 指向 Electron `userData`，因此桌面 state 在 `<userData>/crewstation`（或 legacy `opencode`）。

注意：`Global.make()` 的 `config` 字段可以使用 `OPENCODE_CONFIG_DIR`，但部分代码直接使用静态 `Global.Path.config`。

## 3. 全局配置加载

`packages/opencode/src/config/config.ts`：

写入目标 `globalConfigFile()` 的优先级：

1. `crewstation.jsonc`
2. `crewstation.json`
3. legacy `config.json`
4. 默认 `crewstation.jsonc`

加载合并顺序：

```text
config.json（legacy）
  -> crewstation.json
  -> crewstation.jsonc
```

后者覆盖前者。旧 TOML `config` 会被导入成 `config.json` 并删除。

其他行为：

- 缺失 `$schema` 会尝试写回文件（副作用，失败被吞掉）。
- managed config 仍从旧的 OS 路径读取：`/Library/Application Support/opencode`、`ProgramData\opencode`、`/etc/opencode`，但只匹配 `crewstation.json(c)`。
- macOS managed preference domain 仍是 `ai.opencode.managed`。

## 4. 项目配置发现

`packages/opencode/src/config/paths.ts`：

### 文件

从 instance directory 向上搜索到 worktree：

```text
crewstation.json
crewstation.jsonc
```

搜索结果反转后合并，近者最后写入，因此近者覆盖远者；同一目录内 `.jsonc` 覆盖 `.json`。

### 目录

```text
Global.Path.config
  -> 从 instance directory 向上每个 .crewstation
  -> ~/.crewstation
  -> OPENCODE_CONFIG_DIR
```

当前实现的问题：

- 文件搜索做了 `toReversed()`，目录搜索没有。
- 目录 merge 是 last-wins，因此祖先目录或 `~/.crewstation` 可能覆盖更近的项目 `.crewstation`。
- 这与文件优先级不一致，审查时需要确认设计意图。

其他开关：

- `OPENCODE_DISABLE_PROJECT_CONFIG` 禁用项目文件/目录发现。
- `OPENCODE_CONFIG` 增加显式文件。
- `OPENCODE_CONFIG_CONTENT` 作为 local 最后合并。
- `Config.updateGlobal()` 使用静态 `Global.Path.config`，忽略 `OPENCODE_CONFIG_DIR`。
- `Config.update()` 写入 `<project>/config.json`，但项目发现只读 `crewstation.json(c)`，这是一个疑似 dead write。

## 5. 数据库

`packages/core/src/database/database.ts`：

文件名：

```text
channel = latest | beta | prod | DISABLE_CHANNEL -> crewstation.db
其他 channel -> crewstation-<sanitized-channel>.db
```

示例：

- Desktop dev 默认：`crewstation-dev.db`
- `deploy:headless` 默认 channel `local`：`crewstation-local.db`
- `build:server` 未设置 channel 时可能使用当前 git 分支：例如 `crewstation-context-reconciliation.db`

显式路径：

- `CREWSTATION_DB` / `OPENCODE_DB`
- `:memory:` 或绝对路径原样使用
- 相对路径拼到 `Global.Path.data`

Pragma：

```text
WAL
synchronous=NORMAL
busy_timeout=5000
cache_size=-64000（约 64 MB）
foreign_keys=ON
wal_checkpoint(PASSIVE)
```

`Database.path()` 在模块加载时解析；导入后再改环境变量不会改变路径。

## 6. 数据库迁移

脚本：`script/migrate-db.ts`

```powershell
bun run migrate:db --from <old.db> --to <new.db>
```

行为：

- 旧库以只读方式打开。
- `VACUUM INTO` 到临时目标，再 rename。
- 目标已存在则拒绝。
- 不修改/删除旧库。
- 不检查 schema 或完整性；不迁移 sidecar 文件；不自动停止运行中的应用。

migration 行为（`packages/core/src/database/migration.ts`）：

- 空库：建 schema、建 migration 表、全部标记已应用。
- 已有 `session` 表：只应用待执行 migration。
- 非空但没有 `session` 表：`Effect.die`。
- 旧的 `__drizzle_migrations` 会迁移到新 migration 表。

## 7. Auth 与 backup

### Provider auth

- `<data>/auth.json`，权限 `0o600`。
- 支持 OAuth、API key 多 key、well-known auth。
- `CREWSTATION_AUTH_CONTENT` / `OPENCODE_AUTH_CONTENT` 可覆盖内容。
- MCP auth：`<data>/mcp-auth.json`。

### Server auth

- Basic 密码来自 `CREWSTATION_SERVER_PASSWORD` / `OPENCODE_SERVER_PASSWORD`。
- token store：`<state>/server-auth.json` 或 `OPENCODE_SERVER_AUTH_FILE`。
- access `oc_at_*`，refresh `oc_rt_*`；只存 SHA-256；access 15 分钟，refresh 30 天，最多 50 session。
- 端点：`/global/auth/login|refresh|logout|session`。
- `packages/server/src/auth.ts` 与 `packages/opencode/src/server/auth.ts` 读取的 env 名称不完全一致，审查时需要确认实际装配层。

### Backup

- 配置：全局 `backup` 段。
- 凭据：`<state>/backup/auth.json`（`0600`）。
- 状态：`<state>/backup/status.json`。
- staging：`<cache>/backup/staging-*`。
- 锁：Flock `backup:run`。
- `OPENCODE_BACKUP_TOKEN` 覆盖已存 secret。
- DB 异步快照到 staging；1 MiB chunk；manifest version 1。
- 备份源包括 `auth.json`、`mcp-auth.json`、可选 tool-output/snapshot、配置文件和可选项目配置。
- **不包含** `server-auth.json`、backup auth/status。
- 远程 restore 把 `data/*` 映射到当前 data root，`config/*` 映射到当前 config root。

`backup-server` 是独立 Python 服务，不随 app 启动；默认 `127.0.0.1:8787`，无 TLS，远程使用应放在 Tailscale/反向代理后。

## 8. 当前项目配置迁移状态

2026-12-05 已扫描 `F:\`、`H:\` 并迁移 46 个项目根：

- 45 个 `.opencode/` -> `.crewstation/`
- 21 个 `opencode.json` -> `crewstation.json`
- 全部复制，旧文件保留，0 失败，逐文件校验 0 差异
- 报告：`F:\crewstation\.crewstation\migration-config-2026-12-05.md`

注意：

- `F:\crewstation` 和 `F:\opencode-source` 的新配置当前是 untracked。
- 2026-12-06 已迁移数据库：`opencode-dev.db` -> `crewstation-dev.db`（397 sessions），`opencode-local.db` -> `crewstation-local.db`，`opencode-context-reconciliation.db` -> `crewstation-context-reconciliation.db`。
- 迁移前的旧 `crewstation-dev.db`（368 sessions，含 4 个 source 没有的 session）备份在 `~/.local/share/opencode/crewstation-db-backup-20261206-135738`，未合并。
- 旧 `opencode-dev.db` 仍被运行中的旧 app 写入；新库是迁移时快照。
- 旧 `.opencode` 中的 `memory.md` 已复制到 `.crewstation/memory.md`。

## 9. Boost 覆盖

设置入口：`Settings → Developer → Boost`。

配置位置：全局 `crewstation.jsonc` 的 `experimental.boost`。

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

实际生效点：

- 输出上限：`ProviderTransform.maxOutputTokens`（仍 clamp 到 `model.limit.output`）
- system prompt 预算：`ContextBudget.totalBudget` / `assembleSections`
- 通用工具输出与 read：`Truncate.limits`
- 压缩预留：`session/overflow.ts`
- 压缩后保留最近 tokens：`session/compaction.ts`

Boost 不影响权限、认证、provider 真实上限、SQLite/HTTP body 或 semantic 授权边界。

## 10. 全局状态面板

入口：

- `Settings → Developer → Status`
- 命令面板 `Open global status`
- 快捷键 `mod+shift+d`
- 标题栏状态弹层底部的 `Global status`

面板只展示全局运行时信息：

- Overview：GUI/server build、health、server URL/auth type、全局默认 model/small_model
- Providers：provider 数量、模型数量、连接状态、provider 列表
- Services：活动目录的 MCP、LSP、semantic、plugins
- Storage：config/state/home/project 路径、Boost 限制、全局警告
- Diagnostics：全局事件计数、service/init 错误、DebugBar、桌面端日志导出

不读取或展示 session、消息、token 用量、权限请求、团队成员等会话特有数据。

完整设计：`specs/status-panel.md`。

## 11. 审查清单

- [ ] 任意读取配置的代码是否只使用 `crewstation.json(c)` / `.crewstation`。
- [ ] 是否仍存在静默回退旧项目配置的路径。
- [ ] `Config.update` 写入的 `config.json` 是否真的会被读取。
- [ ] 目录配置 merge 顺序是否符合“近者优先”。
- [ ] 新数据库路径是否只使用 `crewstation*.db`。
- [ ] 切换 build channel 是否会意外切换数据库文件。
- [ ] 迁移脚本是否可能覆盖目标库或读取不完整快照。
- [ ] backup 是否包含敏感文件，凭据是否按密码级保护。
- [ ] 服务端认证 env 名称在两层实现中是否一致。
- [ ] 文档中的旧 `.opencode` / `opencode.json` 描述是否误导用户。
- [ ] Boost 值是否仍被模型/provider 上限和权限/安全边界正确 clamp。
- [ ] 状态面板是否只聚合全局数据，不引入 session/团队字段。
