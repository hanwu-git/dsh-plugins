# 会话累计文档（@local/session-docs）

在 DSH 每个已完成回合的末尾，在官方交付卡片之外，新增一个「本次会话累计文档」清单。官方每回合交付卡片完整保留，新清单与其共存。

- **范围**：当前会话中通过 `present` 成功声明的交付文件，加上同一会话中 `workspace/changes` 记录的改动文件；不列用户附件。每张卡片标注来源：`交付` / `改动` / `交付·改动`。
- **文件工具改动兜底（v0.2.3）**：Host 投影同步折叠会话 cwd 内成功的 `write` / `edit` / `apply_patch` 工具调用（`tool/call` 配对 `tool/result`，失败不记、cwd 外忽略），持久保存在投影 state 中；当官方 `workspace/changes` 摘要不可用（如会话重载后内存态丢失）或漏记某回合时自动补位，官方摘要可读的回合则跳过，避免重复与忽略文件噪声。
- **已删除的临时文件不显示（v0.2.4）**：仅由兜底改动带出的条目，若文件已不存在（`stat` 为 missing）则从清单中移除，避免删掉的临时脚本以「文件缺失」长期占位；`present` 声明与官方 `workspace/changes` 记录的条目仍保留 missing 状态，被删的交付物照常可见。
- **去重与排序**：按规范化路径去重（同一路径 present 优先，保留描述与打开坐标），按文件最近修改时间（`mtime`）倒序排列；时间相同按声明事件序号、下标、路径兜底。
- **呈现**：文件卡片含类型图标、文件名、大小（如 `8.1 MB`）与修改时间；默认显示前 3 张，「查看所有产物（N）」可展开全部。
- **打开**：交付文件主点击用官方 `api/present.open` 以系统默认应用打开；改动文件无交付坐标，主点击走右侧栏预览；Host 不可用（422）时回退预览并提示。
- **右键菜单**：卡片右键或点「⋯」打开 DSH 共享文件菜单（与官方交付卡片同款，可打开/在文件夹中显示/预览）。
- **latest-only**：只在当前会话最后一个已完成回合渲染，向上翻阅历史回合不会出现多份累计块。

数据与边界：Host 侧 `ctx.sessionProjections` 单元把 `deliverables/presented`、`workspace/changes` 事件及文件工具 `tool/call` + `tool/result` 配对纯函数折叠（`workspace/changes` 改动文件列表在查询时经 `ctx.workspaceChanges.summary` 读取，事件本身只带回合号；摘要不可用或漏记时由持久折叠的 `edits` 兜底）；只读路由 `POST /session-docs/list` 仅接受 `sessionId`，逐文件 `fs.stat` 分类排序，不接受任意路径。插件不解析会话日志、不写额外持久化状态。

本插件为 profile 级外挂 bundle，不修改 DSH 安装包。禁用或移除后 DSH 恢复原状。
