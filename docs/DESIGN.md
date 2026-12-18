# 总管模式 · 设计（v0 / MVP）

## 一句话

把一次会话从「你问，它答」改成「你交办，它办到可验收」：**立契 → 派单 → 验收 → 交班**。

三条支撑：

1. **窄主编排**：主对话的工具面在 agent scope 上被 `tools.restrict` 收窄；重活与过程数据留在 worker 的上下文里。这是本仓库的 `guard.mjs`，只依赖 DSH 的公开扩展点。
2. **有账本**：`.dsh/chief/ledger.md` 记长期规矩、决定与教训；`.dsh/chief/missions/<slug>.md` 记一份任务的契约、进度、验收回执与交班条。上下文压缩或换会话都不丢。
3. **有验收**：先冻结验收标准；完成前由没参与执行的 fresh subagent 逐条核对并给证据。验收员说 PASS 之前不许说完成。

## 为什么这样切 v0

| 决定 | 理由 | 代价 |
|---|---|---|
| 只做一个 preset，不写 Host 插件 | 先验证工作法是否值得用；安装成本最低 | 无自动注入、无 `/案卷` 命令、无面板 |
| 自写 `guard.mjs` | 只依赖 DSH 0.3.0-rc.2 的公开扩展点；不背 dsh-multitask 的来源与归属 | 约 240 行自己维护；切 preset、tools/change 重入、子代理兄弟 scope 都要自己测 |
| 主对话保留 `write` `edit` | 案卷、契约、验收回执要由主对话当场写，否则每次都要派一个「书记员」 | 路径限制目前是人格约束：不许改 `.dsh/chief/**` 以外的东西。工具面收窄本身仍是机制 |
| 不装 `tool-schedule` | schedule 工具对子代理硬拒绝，协调者也用不到；v2 的批办到期推进还没做 | 无定时值守 |
| 不要专门的验收 worker provider | fresh `subagent` + 固定简报已能实现独立性 | 验收简报由主对话组织，格式靠技能约束，不是 schema 强制 |
| 没有自动读取 ledger 的钩子 | v0 靠人格第 1 条「进入后先读」；一次 `read` 就能带回来 | 新会话首轮有一次额外读；模型忘了就会漏 |

## 文件与状态

```
<workspace>/.dsh/chief/
  ledger.md             长期规矩 / 已定的事 / 教训；一行一条，带日期
  missions/<slug>.md    契约 + 进度 + 验收回执 + 交班条（阶段收口前保留）
  closures/<日期>-<phase>.md  阶段收口的一页摘要
  evidence/<mission-id>/ 过程证据草稿（结案 / 收口时清理）
```

任务 `status`：`active`（在办）→ `waiting`（等用户/外部）→ `verifying`（待验收）→ `done` / `cancelled`；卡住写 `blocked`。

### 守卫重写

最初的 v0 守卫改编自 dsh-multitask（MIT，带第三方 LICENSE）。2026-12-16 按用户要求重写为
`presets/chief/guard.mjs`，删掉原文件与第三方 LICENSE；现在根 `LICENSE` 是本仓库的 MIT。
新实现的行为要点：

- `agent/created` 时读 agent 当前 composition 的 preset；属于 chief、且不是被委派的子代理，才在 `agent.ctx.tools` 上 `restrict`。
- 保留集是白名单；`deny = 当前可见 ∪ 旧 deny − 保留集`。旧 deny 用来还原被限制后的可见面，并发现新注册的工具。
- 切到别的 preset、agent 被释放时，立刻卸掉限制，避免残留的 deny 误伤下一个模式。
- `tools.restrict` 会同步发 `tools/change`；用 pending 队列和 `flushing` 闸门合并重算，最多 4 轮。
- 子代理判定用 header 的 `origin: subagent` / `parentSession` / `delegationDepth > 0`。

### 实测到的守卫边界（v0.1）

- 主对话 23 个工具，worker 60 个；37 个名字被摘掉，含 `bash`、`apply_patch`、`web_search`、`plugin_manager` 与两套 MCP。见 `docs/VERIFY.md`。
- `cua_run_code` 摘不掉：`dsh-cua` 在 `createScope(agent.ctx, agent)` 上注册它，`tools.restrict()` 只过滤继承面。
  这是 v0 的已知漏网，v1 需要处理。除此之外，本机实测的主对话工具面与保留集一致。

契约模板在 `skills/chief-contract/SKILL.md`；验收步骤在 `skills/chief-verify/SKILL.md`；交班与 ledger 在 `skills/chief-handover/SKILL.md`。

### 上下文节流（2026-12-17）

- 自动压缩阈值不改：压缩会丢上下文，任务进行中代价大。改为压每次读入的上限和 worker 回传的长度。
- `cordis.patch.yml` 的 `tool-fs` / `tool-fs-search`：`readLimit: 200`、`readMaxBytes: 8000`、`grepMaxMatches: 60`、`grepMaxLineBytes: 1000`、`globMaxResults: 60`。preset 级配置，总管和同一 preset 下的 worker 都适用；worker 读大文件用 `offset` 续读或 `bash`。
- 每份 worker brief 末尾附「回传约定」：最终回复 ≤1,500 字符（验收员 ≤2,000），只写结果 / 关键证据（路径:行号）/ 剩余风险 / 下一步；长论据写证据文件。写进人格硬规矩第 7 条、`chief-contract` 与 `chief-verify`。

### 验收分级（2026-12-17）

- 起因：硬规矩 2 无条件要求 fresh subagent 验收，小件也走两趟。上一轮 chief 主会话 9 次 `subagent` 派单里有 3 次是独立验收员。
- 契约模板加「验收方式」：`自验` 或 `独立验收`；不写或拿不准按独立验收。
- `自验` 仅限同时满足：一个 worker；只动本地 1–2 个文件、可逆；不涉及对外/发布/花钱/删除/改配置/密钥；每条验收标准都能用 `read` / `grep` / `glob` 直接核对。其余（多文件、代码行为变更、跨会话正式交付、判据要跑测试、拿不准）走 `独立验收`：派 fresh subagent。
- 自验同样写逐条证据回执；失败发回原 worker 返工，范围变大或拿不准改回独立验收。交班与结案先看回执。

### 案卷不进 git（2026-12-17）

- 风险：`.dsh/chief/**` 在工作区里，未忽略时 `git status` 显示 `?? .dsh/`，`git add -A` 会把案卷带进提交。
- 方案：第一次写 `.dsh/chief/**` 前，先写 `.dsh/chief/.gitignore`，内容一行 `*`；Git 连该文件带整个 `chief/` 目录一起忽略。本地生效、不改仓库的 `.gitignore`、`.dsh/skills/` 等兄弟目录不受影响。
- 闸门：涉 git 的 worker brief 要求只按明确路径 `git add`；禁止 `git add .` / `git add -A` / `git add -f .dsh/chief`；提交前查 `git status --short` 与 `git diff --cached --name-only` 没有 `.dsh/`。写进人格硬规矩第 8 条与 `chief-contract`。

### 案卷清理（2026-12-18）

- 现状实测：`/Users/sugar/功率预测/.dsh/chief` 共 762 个文件、约 53 MB；其中 `evidence/` 747 个文件、约 53 MB（占文件数 98.0%、体积 99.7%）；13 份 mission 全为 `done`，`missions/` 约 136 KB、`ledger.md` 约 12 KB。占地方的是结案后的过程证据，不是任务契约。
- 生命周期：任务 `done`（验收回执、结案行写完，值得留的教训进 ledger）后删 `.dsh/chief/evidence/<mission-id>/`；mission 文件留到阶段收口。回执要能独立成立：写仓库文件:行号、交付物路径、commit，或验收命令与关键数值，不能只指向要删的 evidence；evidence 是一次性草稿，worker brief 明说交付物与唯一原始数据不能只放那里。
- 阶段/项目收口：写一页 `.dsh/chief/closures/<YYYY-MM-DD>-<phase>.md`（每份已结案 mission 一行：结果、验收 N/N、交付物、遗留），ledger 只留仍有效的规矩/决定/教训，再删已并入的 mission 与 evidence；未结案不碰。
- 授权与执行：清理只限 `.dsh/chief/**` 内列明的路径，拿不准就保留；总管没有 bash，删除由一个短清理 worker 按显式清单执行，回传 `test ! -e` 与文件数/体积。结案清证据是固定授权，其他删除仍先问用户。写进人格硬规矩第 9 条、三份技能、双 README 与 `scripts/check.mjs`。

## 下一步（不在 v0）

- **v1 宿主插件**
  - `session/created` 或首步前自动注入 ledger 摘要与未结任务的交班条。
  - `/案卷` `/待决` 命令；`/结案`。
  - 验收回执校验：没有 PASS 回执的 mission 不许把 `status` 改为 done（工具层或守卫层）。
  - 给主对话一个只写 `.dsh/chief/**` 的窄工具，摘掉 write/edit 的路径软约束。
  - 会话投影 + 面板：在办 N · 等你定 M · 后台在跑 K。
- **v2 批办与值守**
  - 每张决策卡有默认方案与到期时间；到期后由定时任务按默认推进并写入账本。
  - 离场模式：只做可自验、可逆的活；设计变更积压为「待决」；回来先报「已积压待决项 N 条」。
  - 每天早上生成一次交接简报（用户明确要求才开）。

## 与现有模式的关系

- `standard`：自己干，满工具面。
- `dsh-multitask`：主对话只派单、汇总；子代理四类，看门狗与审批闸门齐全。
- `chief`：在 narrow 主对话之上，加了契约 / 分级验收 / 跨会话案卷 / 交班条。没有复制 multitask 的 PTC、minimal worker、审批闸门与看门狗；这些可在 v1 再按需接入。
