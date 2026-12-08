# 积分浮窗 更新日志

## 0.3.0 (2026-12-08)
- 豆包渠道对接 dsh-doubao-dock（豆包工作）的 `/state`：主数值取账号 `available`，详情显示套餐与已用/总额。
- 「3 天内到期」列取 `expiringSoon`（无该字段时按各额度窗口 `resetAt` 求和与最早到期），与 trae/workbuddy 模板一致。
- 无当前账号额度时回落首个账号，完全无额度显示「未登录」。

## 0.2.1
- Tabbit 国内/国际双渠道接入；渠道开关与统一模型中心联动（localStorage `umc:disabled-providers:v1`）。

## 0.1.0
- 初始版本：左下角「积分」入口，浮窗汇总各已接入平台当前积分余额。
