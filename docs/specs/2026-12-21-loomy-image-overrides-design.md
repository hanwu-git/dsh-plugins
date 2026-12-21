# Loomy 连接器 0.5.3：模型「图片输入」勾选（覆盖官方声明）设计

日期：2026-12-21 · 状态：已确认（老韩拍板「覆盖官方声明」+「确认，开干」）

## 背景

豆包设置卡（dsh-doubao-dock）每个模型行有「图片 ☑」勾选，勾选结果决定 adapter 向 DSH
声明 `inputModalities: ['text','image']`。loomy 卡的模型表目前是纯只读三列
（模型/上下文/计费），图片能力完全跟随 Loomy 官方 `inputTypes`，用户无法纠正
官方声明（如 `spark-x2.6` 只报 `text`）。

## 目标

模型选择器目录与实际请求的图片能力由「官方声明 + 用户覆盖」共同决定：
- 默认跟随官方 `inputTypes`（声明 `image` 的默认勾上）；
- 用户手动勾选/取消即覆盖官方声明，即时生效。

非目标：生图模型（`image === true` 展示行，seedream/Hy-Image/seedance）不参与——
它们本就不进 DSH 模型目录。

## 数据

- 覆盖表 `{ "<modelId>": boolean }`，持久化到 `~/.loomy/config/image-overrides.json`。
- 无条目 = 跟随官方；条目值 = 最终生效值。
- 读写经 Host（插件自有数据文件），不进插件 Config schema，规避 settings.write
  volatile 校验雷区（composer-buttons 0.2.8 的教训）。

## Host 改动（src/adapter.ts、src/index.ts）

1. 新模块级读写：`readImageOverrides()` / `writeImageOverrides()`（容错：文件缺失/
   损坏视为空表；写入原子 tmp+rename）。
2. `modelFields()`：`supportsImages: overrides[model.id] ?? model.supportsImages`，
   决定 `input: ['text','image'] | ['text']`。
3. adapter 快照重建点应用覆盖；新增 Host 路由（挂现有 webServer 注册模式，auth required）：
   - `GET /plugins/dsh-loomy-connect/image-overrides` → 当前表 + 各模型生效值；
   - `POST` body `{ modelId: string, supportsImages: boolean }` → 更新表、写文件、
     `invalidate()` 重建快照、`ctx.emit('llm/models-updated', 'loomy')`。
4. `models()` 载荷（card 数据源）补 `supportsImages`（覆盖后生效值）。

## 卡片 UI（src/client/LoomyPluginCard.tsx + card-css.ts + locales.ts）

- 模型表加第 4 列「图片」：checkbox，样式对齐豆包卡 `dbd-model-flag` 模式
  （小勾选 + 「图片」字样，title 说明"默认跟随官方声明，勾选即覆盖"）。
- 生图行（`image === true`）渲染 `—`。
- 勾选变化即 POST：乐观更新本地状态，失败回滚并显示错误提示；无「保存」按钮。

## 错误处理

- 覆盖文件损坏 → 忽略并按空表运行，下次写入重建。
- POST 失败 → 卡片回滚勾选态 + 错误文案。
- 官方目录刷新不冲掉覆盖（覆盖按 modelId 独立于目录快照）。

## 验证

1. 离线 harness（复用 verify-offline.mjs 骨架）：
   - 覆盖 true → `model.input` 含 `image`；覆盖 false → 仅 `text`；无覆盖 → 跟随官方；
   - 路由 GET/POST 写读一致、`models-updated` 事件触发断言。
2. `pnpm run typecheck` + `pnpm run build`（lib/ 同步入库）+ `node --check`。

## 版本

0.5.3，CHANGELOG 记录；发布（commit + 刷索引 + push）在验证通过后另行确认。
