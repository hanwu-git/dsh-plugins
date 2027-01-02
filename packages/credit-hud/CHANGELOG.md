# 积分浮窗 更新日志

## 0.3.4 (2026-12-31)
- 豆包渠道改接 `dsh-connect-doubao-plus`（与统一模型中心「豆包工作」渠道同源）：读 `/plugins/dsh-connect-doubao-plus/quota`，主数值取 `available`（各额度窗口 `totalAmount - usedAmount` 之和），详情显示 `plan` 与主窗口（优先 `monthly`，免费账号回退 `incentive[0]`）的 `usedAmount/totalAmount`。
- 「3 天内到期」列：对 `monthly` 与 `incentive[]` 中 `resetsAt` 落在未来 3 天内的窗口累加 `totalAmount - usedAmount`，`resetsAt` 取最早的一个作为悬浮提示；`resetsAt` 为毫秒时间戳（兼容 ISO 字符串）；不臆造仅百分比窗口的数额。
- 登录态：`ok:false` 时再查同插件 `/auth` 的 `signedIn`，未登录显示「未登录」，其余失败显示插件返回的 `error` 文案；`exhausted:true` 时状态点转黄。
- 旧 `dsh-doubao-dock/state` 依赖移除；`verify-credit-hud-doubao.mjs` 按新契约重写用例。

## 0.3.3 (2026-12-27)
- `engines.dsh` 改为 `>=0.3.0-0 <0.5.0-0`：兼容 DSH 0.3 系列与 **0.4 大版本下全部小版本**（0.4.0 ~ 0.4.x），上限不含 0.5.0。
- 注意 semver 预发布规则：单段范围会排除 `0.4.0-alpha/rc`，若将来需要在 0.4 预发布上安装，需改写成 `^0.3.0-rc.4 || ^0.4.0-0`。

## 0.3.2 (2026-12-24)
- 新增 LongCat 渠道行。LongCat 走 `dsh-llm-pi-ai` 的 API Key 直连，公开 API 没有余额/用量接口（计费只在 longcat.chat 网页控制台），因此该行只如实报告连接状态：Host 新增只读路由 `/plugins/credit-hud/longcat`，读运行中的 LLM 注册表（`listProviders` + `listModels('longcat')`），返回「已注册 / 密钥是否可解析 / 可用模型数」。
- 余额单元格显示「—」，不臆造数字；状态文案：`{count} 个模型可用 · 无额度接口` / `未配置 API Key` / `未声明 longcat 路由`。
- 渠道开关仍与统一模型中心联动（`umc:disabled-providers:v1` 中的 `longcat`）。

## 0.3.1 (2026-12-08)
- 左下角新增「设置」入口（排在「积分」上方），一键打开设置面板，省去「头像 → 设置」两步：优先调用官方 `settings.open` 快捷命令，命令不可用时回落到账号菜单的「设置」行。
- 修正登录态判断：豆包工作的 `/state` 额度字段是 `quotas`（复数，按账号键控），不再误显示「未登录」；Tabbit 的 region 为 `tabbit-cn`/`tabbit-global`，补前缀匹配后不再误显示「未登录」。

## 0.3.0 (2026-12-08)
- 豆包渠道对接 dsh-doubao-dock（豆包工作）的 `/state`：主数值取账号 `available`，详情显示套餐与已用/总额。
- 「3 天内到期」列取 `expiringSoon`（无该字段时按各额度窗口 `resetAt` 求和与最早到期），与 trae/workbuddy 模板一致。
- 无当前账号额度时回落首个账号，完全无额度显示「未登录」。

## 0.2.1
- Tabbit 国内/国际双渠道接入；渠道开关与统一模型中心联动（localStorage `umc:disabled-providers:v1`）。

## 0.1.0
- 初始版本：左下角「积分」入口，浮窗汇总各已接入平台当前积分余额。
