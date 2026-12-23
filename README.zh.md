# dsh-chief — 总管模式

> 给 DeepSeek Harness 的 super-agent 会话模式。**总管亲自只读验真与派单，worker 干活，高效验收交付。**

[English](README.md) · 适用于 DSH `>= 0.3.0-rc.2`

## 它做什么

| 机制 | 落点 | 一句话 |
|---|---|---|
| 窄主编排 + 只读 `bash` | `presets/chief/guard.mjs` | 主对话保留只读核对与受白名单保护的只读/验真 `bash`（`git status/diff/log`、`npm run check`、`pytest`、`selftest.py` 等）；改项目文件与写命令全交给 worker；总管 `cua_run_code` 在 `pre-execute` 被拒。 |
| 有限复用防膨胀 | `presets/chief/guard.mjs` | 同一任务短链路可用 `send_message` 复用 worker 省冷启动，但 guard 硬封顶**单 worker 最多续接 2 次**（`maxSendPerWorker: 2`），防上下文滚雪球。 |
| 按需 Timeline | 原生 goal + Timeline | 日常 1–4 步任务**默认不建 Timeline 树**；仅超长/跨会话任务按需建树并用 `create_goal` 管长目标。 |
| 高效验收 | 执行自证 + 总管只读 `bash` | 默认主控自验（worker 自证 + 总管 1 秒跑门禁/看 diff）；仅无门禁跨模块大改或高风险任务开 fresh 独立验收，返工满 2 轮止损。 |

## 怎么用

1. （可选）在 **插件 → 更多 → Timeline** 启用 DSH 自带的 Timeline（超长任务时使用）。
2. 新建会话，在模式选择器里选 **总管模式**（preset id `chief`）。
3. 直接说你要的结果。

## 默认工作流

1. 一问一答的短问题直接答；查 git 状态、看 diff 或跑本地门禁，总管用自己的只读/验真 `bash` 直接完成，不再冷启动侦察 worker；但派单前最多 1–2 步粗定位，不替 worker 通读业务源码与测试细节。
2. 日常 1–4 步任务默认不建 Timeline 树；仅超长、跨会话或 ≥4 个独立阶段的任务按需复用或新建 `timeline_tree`，并在关键里程碑与派单合并批量更新 `timeline_tasks`（无 Timeline 时用 `todo_write` 回退）。
3. 派 `subagent` 执行修改/命令：互不依赖的子任务同轮并行派发；用户已明确授权的常规操作（如 `commit`/`push`/`tag`、按定稿改小配置）把前置核对与执行合并进同一个 worker；brief 指针化，不粘贴大段源码或日志。
4. 同一仓库、同一目标的连续短步骤可复用同一个 worker（`send_message`），但 guard 硬限制**单 worker 最多续接 2 次**；达上限、跨模块、换大阶段或卡死返工时新开 fresh `subagent`。`subagent_fork` 默认不用。
5. **默认主控自验**：常规开发、小件、有确定性门禁（`npm run check`、`pytest`、`selftest.py` 等退出码 0）的任务，以及用户已明确授权的机械收尾（普通 `commit`/`push`/打新 tag、按定稿微调配置），由执行 worker 附实测回执与 `git diff --stat`，总管用只读 `bash`/`read`/`grep` 抽查即可交付，不再另开 fresh 独立验收员。
6. **独立验收**（fresh subagent，不复用原验收员）仅保留给无自动化门禁的跨模块大改、高风险架构/安全判断、范围失控或未授权前的不可逆对外操作；结果按「阻断项 / 非阻断微瑕」分级，核心复验通过后非阻断微瑕不再重开独立验收，返工满 2 轮未收口停下请用户裁决。

## 默认不写案卷

不建 mission、契约、ledger、验收回执、evidence 目录或收口摘要，也不默认创建 `.dsh/chief/`。只有两种例外：

- 用户明确说「记住」：把那一句写进 `.dsh/chief/notes.md`。
- 确实要在新会话接着办：写 `.dsh/chief/next.md`，最多 10 行，只写结果、下一步、阻塞；用户在新会话说「继续」时再读。

第一次写 `.dsh/chief/**` 前先写 `.dsh/chief/.gitignore`（一行 `*`）。涉 git 的 worker brief 要求按明确路径 `git add`，禁止 `git add .`、`git add -A`、`git add -f .dsh/chief`，提交前确认暂存清单没有 `.dsh/`。

## 模型路由（按实时配额动态分档）

- **实时配额探测**：总管可通过只读 `bash` 跑 `agy usage` 查实时余额（单次会话缓存），按 Gemini 组剩余配额自动切三档：
  - **充裕档（5h ≥ 30% 且周剩余 ≥ 30%）**：多文件实现、重构、排障、文档重写直接派 `antigravity(slot: "fast")`（`gemini-helium` + `medium`，并发 ≤ 2）；方案/规划/架构首轮直上 `antigravity(slot: "deep")`（`gemini-4-neon` + `high`）；纯机械活（`commit`/`push`/`tag`、简单检索）走原生 `subagent`（`deepseek-v4.1-flash`）。
  - **节流档（5h < 30% 或周剩余 < 30%）**：收紧回原生 `deepseek-v4.1-flash` 主力 + Antigravity 仅用于架构/卡壳升级（≤ 2 次/目标，并发 1）。
  - **告急档（5h < 10% 或周剩余 < 10%）**：暂停 Gemini 槽位，全面退回原生并提示刷新时间。
- **权限与拦截**：`antigravity` 统一沿用 `mode: "auto"`，严禁传 `mode: "plan"`（已由 `guard.mjs` 在 `pre-execute` 硬拦截）。

## 主对话保留的工具与 pre-execute 守卫

白名单在 `presets/chief/guard.mjs`（并可在 `cordis.patch.yml` 的 `keep` 追加），按 agent 自己的 scope 收窄：

- 只读核对与受限本地验真：`read` `grep` `glob` `bash`（仅放行只读查看与确定性本地检查命令）
- 派单与模型选择：`subagent` `subagent_fork` `send_message`（单 worker 最多续接 2 次）`list_agents` `list_subagent_models` `interrupt_agent` `workflow`；`cordis.patch.yml` 追加 `antigravity` `list_antigravity_models`
- 后台恢复：`job_list` `job_output` `job_kill`
- 进度（按需）：`timeline_tree` `timeline_tasks` `timeline_pull` `timeline_read` `timeline_reply`、`create_goal` `get_goal` `update_goal`、`todo_write`（回退）
- 交互：`ask_user_question` `present` `skill` `exit_plan_mode`
- 直接写文件：`write` `edit`（仅允许 `.dsh/chief/.gitignore`、`notes.md`、`next.md`）

`wait_agent` 刻意不在白名单里。所有机制拦截均在 `tools/pre-execute` 派发前执行（`cua_run_code` 禁用、`write`/`edit` 路径白名单、`bash` 只读/门禁命令白名单、`send_message` 单 worker 续接次数上限、`antigravity` 禁止 `mode: "plan"`）；worker 和其他 preset 完全不受限制。

## 上下文上限与 worker 回传

`cordis.patch.yml` 的配置同时作用于总管和同一 preset 的 worker：

| 工具 | 配置 | 单次上限 |
|---|---|---:|
| `read` | `readLimit` / `readMaxBytes` | 500 行 / 32,000 字符 |
| `grep` | `grepMaxMatches` / `grepMaxLineBytes` | 60 条 / 每条 1,000 字符 |
| `glob` | `globMaxResults` | 60 条 |
| `tool-result-pruner` | `thresholdChars` / `head` / `tail` | 16,384 / 8,192 / 2,048 字符 |

每个 worker brief 末尾附「回传约定」：只写结果、关键证据（命令/退出码/路径:行号或数值）、剩余风险、下一步；不复述过程、不设字数上限。

## 安装与生效

- 用 DSH 的 `plugin_manager` 的 `install_bundle`，target 指向本目录。
- 升级 `dsh-chief`（含 `guard.mjs` 或人格改动）后重启 DSH Desktop，再新开总管会话以加载最新组合。

## 验证

```sh
npm run check
# CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief
# CHIEF-GUARD-TEST-OK 20 scenarios
```

检查覆盖 preset 关键项、只读 `bash` 拦截、`send_message` 单 worker 2 次续接上限、`antigravity` 禁止 `mode: "plan"`、`write`/`edit` 路径白名单、`cua_run_code` 的 pre-execute 拒绝与 20 个 mock 场景。实测记录见 [docs/VERIFY.md](docs/VERIFY.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。
