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
  ledger-archive.md     超 120 行时的归档（可选）
  missions/<slug>.md    契约 + 进度 + 验收回执 + 交班条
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
- `chief`：在 narrow 主对话之上，加了契约 / 独立验收 / 跨会话案卷 / 交班条。没有复制 multitask 的 PTC、minimal worker、审批闸门与看门狗；这些可在 v1 再按需接入。
