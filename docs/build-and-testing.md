# 构建、打包与测试

## 1. 构建入口

| 命令 | 脚本 | 输出 |
| --- | --- | --- |
| `bun run build:local` | `script/build-local.ts` | Web UI、semantic jar、server bundle、desktop GUI、BUILD.md |
| `bun run build:local --package` | 同上 | 额外构建 standalone CLI、写 `.build.json`、`electron-builder --win --dir` |
| `bun run build:local --package --deploy <dir>` | 同上 | 复制 `win-unpacked` 到目标目录 |
| `bun run build:backend` | `script/build-desktop.ts backend` | Web UI、`packages/opencode/dist/node`、CLI resources、backend `.build.json` |
| `bun run build:frontend` | `script/build-desktop.ts frontend` | Web UI、desktop `out`，要求 backend state |
| `bun run build:desk` | `script/build-desktop.ts desk` | 只打包已有产物，校验 Build ID/freshness |
| `bun run build:desktop` | `script/build-desktop.ts all` | backend + frontend + desk，win-unpacked |
| `bun run build:installer` | `script/build-desktop.ts installer` | backend + frontend + NSIS installer |
| `bun run build:server` | `script/build-server.ts` | `dist-server/opencode-<platform>-<arch>/bin`，嵌入式 Web UI、启动脚本 |
| `bun run build:semantic` | `script/build-semantic.ts` | `semantic-server/build-local/semantic-server.jar` |
| `bun run deploy:headless [--dry-run]` | `script/deploy-headless.ts` | SSH 远端构建、替换二进制、重启、健康检查、回滚 |

## 2. Build ID 与状态

格式：

```text
<yyMMdd-HHmm>-<git short sha>[-dirty]
```

注入位置：

- server bundle `OPENCODE_BUILD_ID`
- desktop main/renderer
- Web UI
- `/global/health` 的 `build`

状态文件：

```text
packages/opencode/dist/node/.build.json
packages/desktop/out/.build.json
```

字段：

```json
{ "id": "...", "sha": "...", "dirty": true, "time": "...", "builtAt": 0 }
```

注意：

- `build:local` 只有 `--package` 才写 `.build.json`。
- `build:desk` 只校验 backend/frontend state 与产物 mtime，不校验 HEAD、BUILD.md、channel 或 semantic jar。
- `build:server` 没有 state 文件，只检查产物和 `--version` smoke test。
- 切换 build channel 可能切换数据库文件名；见 `docs/configuration-and-storage.md`。

## 3. BUILD.md

表头：

```text
| 时间 | Build ID | 提交 | 本次更改 | 服务端标记 | GUI 标记 |
```

- `build:local` 自动更新或追加一行；同 sha+dirty 会刷新最后一行。
- `build:server` 总是追加一行，GUI 标记为 `-`。
- `build:backend/frontend/desk/installer` 不更新 BUILD.md。
- 当前行模板中存在历史 U+FFFD replacement 字符，追加时注意编码。

构建标记规则：GUI 与 server 必须来自同一构建；不一致先重建。

## 4. 产物布局

| 产物 | 路径 |
| --- | --- |
| server bundle | `packages/opencode/dist/node/node.js` |
| standalone CLI | `packages/desktop/resources/*-cli.exe`（dev channel） |
| desktop main/preload/renderer | `packages/desktop/out/` |
| Windows 解包 | `packages/desktop/dist/win-unpacked/` |
| standalone server | `packages/opencode/dist-server/opencode-<platform>-<arch>/` |
| semantic jar | `semantic-server/build-local/semantic-server.jar` |
| Web UI | `packages/app/dist/`，嵌入 server/desktop |

`packages/desktop/electron-builder.config.ts`：

- 选择最新的 `semantic-server.next.jar` 或 `semantic-server.jar`。
- 有 `packages/app/dist/index.html` 时嵌入 Web UI。
- CLI resources 只在 `channel === "dev"` 时包含。
- `files` 排除 `resources/*-cli*`；生产/beta 包不会带 standalone CLI 资源。

## 5. 测试布局

| 包 | 测试目录 | 命令 |
| --- | --- | --- |
| `packages/opencode` | `test/**` | `bun test test/semantic`、`bun test test/permission` 等 |
| `packages/core` | `test/**` | `bun test`（包目录） |
| `packages/app` | `src/**/*.test.ts(x)`、`test-browser/**` | `bun test`、`bun run test:unit`、`bun run test:browser` |
| `packages/desktop` | 同目录 `*.test.ts` | `bun test` |
| `packages/tui` | 包内测试 | `bun test` |

不要在仓库根运行测试；根 `bun test` 会拒绝。

类型检查：

```powershell
cd packages\core; bun typecheck
cd ..\opencode; bun typecheck
cd ..\app; bun typecheck
```

V1 边界：

```powershell
bun run check:v1-boundary
```

## 6. 当前测试状态

- `packages/opencode/test/semantic`：170 pass（含 project_map 阶段进度/等待）。
- `packages/opencode/test/tool/project-map.test.ts`：5 pass。
- `packages/opencode/test/permission`：92 pass（历史记录）。
- 已知失败：`packages/opencode/test/agent/agent.test.ts` 的 `project reference directories are allowed for external_directory`。
- 已知失败：`packages/app/src/i18n/parity.test.ts` 多个 locale 缺少既有 semantic/agent-teams key（约 109 个）；`semantic.warmup.projectMap` 已补到全部 locale。
- 根 `tsgo` 可能有大量历史错误；以包级 typecheck 为准。

## 7. 本地验证顺序

```text
1. bun run check:v1-boundary
2. 受影响包 bun typecheck
3. 受影响包目标测试
4. bun run build:semantic（如果改 Java）
5. bun run build:local --no-semantic（如果只改 TS/UI）
6. bun run build:local --package（需要打包时）
7. 手工重启 app/server 后验证健康、模型、会话、工具
```

不要自动重启运行中的 app/server；由操作者手动执行。

## 8. 审查清单

- [ ] 构建命令与改动范围匹配；没有用陈旧产物验证新代码。
- [ ] BUILD.md 的 server/GUI 标记一致。
- [ ] `.build.json` 与实际产物一致。
- [ ] 生产/beta 包是否真的需要 CLI resources；当前配置会排除。
- [ ] semantic jar 是否被正确选择/嵌入。
- [ ] 数据库 channel 与部署命令一致。
- [ ] 测试从包目录运行，没有用根脚本。
- [ ] 已知失败是否被误认为本次回归。
- [ ] 没有把密钥、token、部署凭据写入构建脚本或文档。

## 9. 模型快照

构建期模型 catalog 不再由打包器临时发请求或启动 localhost 服务，而是由
`packages/opencode/script/generate.ts` 调用 `models-snapshot.ts` 的纯生成流程：
source 解析 -> JSON 校验 -> 声明式 hooks（remove/add/rename/patch）-> manifest。

完整的来源优先级、hooks 格式、环境变量、manifest 和验证命令见
[model-catalog.md](model-catalog.md)。
