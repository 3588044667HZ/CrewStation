# 模型快照与 Catalog 维护

本文说明构建期模型 catalog 的获取、转换、验证和打包流程。设计目标是：

- 默认离线构建，不把 localhost 服务或临时子进程放进打包链路
- 获取流程在代码里可以按顺序读懂
- 模型增删改由声明式 hooks 控制，便于审查和回滚
- 每次构建都能追踪快照来源、hash 和 hook 结果

## 1. 代码入口

| 文件 | 职责 |
| --- | --- |
| `packages/opencode/script/models-snapshot.ts` | 读取来源、解析校验、应用 hooks、生成 manifest |
| `packages/opencode/script/models-snapshot.hooks.json` | 仓库默认的模型增删改 hooks |
| `packages/opencode/script/generate.ts` | 构建期入口，调用 `loadModelSnapshot()` 并导出 `modelsData` / `modelsManifest` |
| `packages/opencode/script/build.ts`、`build-node.ts` | 把 `modelsData` 注入 server bundle 的 `OPENCODE_MODELS_DEV` |

不要在打包器里重新实现 fetch、过滤或合并逻辑；只调用 `generate.ts`。

## 2. 获取流程

`loadModelSnapshot()` 按固定顺序执行：

```text
1. 选择 source
   显式文件 -> URL -> fallback 快照 -> 空 catalog
2. 解析并校验 JSON
3. 按固定顺序应用 hooks
   remove -> add -> rename -> patch
4. 生成最终 JSON
5. 生成 manifest（source、sha256、数量、hook 结果、warnings）
6. 如设置输出路径，写入快照和 manifest
```

### Source 优先级

文件路径：

```text
MODEL_SNAPSHOT_PATH
MODELS_DEV_API_JSON
MODELS_SNAPSHOT_PATH
OPENCODE_MODELS_PATH
```

URL：

```text
MODEL_SNAPSHOT_URL
MODELS_SNAPSHOT_URL
OPENCODE_MODELS_URL
```

- URL 以 `.json` 结尾时直接请求；否则自动追加 `/api.json`
- 代理：`MODELS_SNAPSHOT_PROXY` 或 `OPENCODE_MODELS_PROXY`
- 超时：10 秒
- URL 失败时默认回退到 fallback；设置 `MODELS_SNAPSHOT_STRICT=1` 则直接失败
- 显式文件路径读取失败会直接失败，不会静默回退
- fallback 默认是 `packages/opencode/test/tool/fixtures/models-api.json`
- 可用 `MODELS_SNAPSHOT_FALLBACK` 覆盖 fallback 路径
- 没有 source 且没有 fallback 时使用 `{}`，并在 warnings 中说明

## 3. Hooks

默认读取 `packages/opencode/script/models-snapshot.hooks.json`；可用
`MODEL_SNAPSHOT_HOOKS` 或 `MODELS_SNAPSHOT_HOOKS` 覆盖。

执行顺序固定为：

```text
remove -> add -> rename -> patch
```

示例：

```json
{
  "remove": [
    { "provider": "some-provider", "model": "old-model" }
  ],
  "add": [
    {
      "provider": "some-provider",
      "model": {
        "id": "new-model",
        "name": "New Model",
        "tool_call": true
      }
    }
  ],
  "rename": [
    {
      "provider": "deepseek",
      "model": "deepseek-flash",
      "name": "DeepSeek V4.1 Flash 1214"
    }
  ],
  "patch": [
    {
      "provider": "deepseek",
      "model": "deepseek-flash",
      "patch": { "release_date": "2026-12-14" }
    }
  ]
}
```

规则：

- `remove.model` 省略时删除整个 provider
- `add` 可以给已有 provider 增加模型；provider 不存在时必须提供 `providerInfo`
- 重复添加同一个 model，或 rename/patch/remove 指向不存在的目标，会直接报错
- `rename` 只修改显示名；其它字段使用 `patch`
- hooks 只处理模型元数据，不能写入 API key、token 或本机路径
- 新增模型时优先写仓库内 hooks 文件并审查，而不是在 Copilot 里长期堆积临时 override

## 4. Manifest 与输出

`loadModelSnapshot()` 返回 `{ text, parsed, manifest }`。manifest 包含：

```text
schemaVersion
source
requestedSource（使用 URL 时）
fetchedAt（使用 URL 时）
sha256（最终 JSON）
providers
models
hookFile / hookSha256 / appliedHooks（使用 hooks 时）
warnings
```

设置 `MODELS_SNAPSHOT_OUTPUT` 时，会写出：

```text
<output>
<output>.manifest.json
```

构建日志会打印 provider/model 数量、source、sha256 前缀和 hook 计数。

## 5. 与 Copilot 的关系

- CrewStation server 通过 `/provider` 暴露构建快照结果
- Copilot 的模型选择器从 `/provider` 读取已连接且支持工具调用的模型
- Copilot 的 `model_overrides` 仅作为运行时补充；长期模型修正应进入本仓库的 hooks 文件并重新构建
- 修改 hooks 后运行一次 CrewStation 构建，Copilot 的 `/api/models` 会自动读取新的 `/provider`

## 6. 当前 DeepSeek 1214 处理

DeepSeek 官方文档说明 V4.1 Flash 1214 仍使用 API 模型 ID：

```text
deepseek-flash
```

因此不新增 `deepseek-v4.1-flash-1214` ID；只在默认 hooks 中把显示名更新为
`DeepSeek V4.1 Flash 1214`。`deepseek-v4-flash` 和
`deepseek-v4-flash-vision-exp` 是已退役别名，不应重新加入 catalog。

## 7. 构建与验证

从 `packages/opencode` 目录运行：

```powershell
bun script/generate.ts
bun test --timeout 30000 --only-failures test/models-snapshot.test.ts
bun run typecheck
```

测试覆盖：

- 读取显式文件
- 应用 rename、patch、remove、add
- 生成 manifest
- 写出快照与 manifest

完整构建由 `build:local` / `build:server` 触发，`generate.ts` 会被打包器直接
`import`；不要为此启动 localhost 服务。

## 8. 维护检查清单

- [ ] 新模型是否确认了官方 API 模型 ID；没有确认前不要把发布日期当 ID
- [ ] 是否优先使用 hooks 文件而不是修改生成的 JSON
- [ ] hooks 目标 provider/model 是否存在，避免静默漏改
- [ ] hooks 没有写入密钥、token 或本机路径
- [ ] 构建日志中的 source、sha256、provider/model 数量符合预期
- [ ] 更新快照后检查 Copilot `/api/models` 是否出现新模型
- [ ] 重新构建后确认 `OPENCODE_MODELS_DEV` 来自本次 `generate.ts`
