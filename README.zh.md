# dsh-chief — 总管模式

> 给 DeepSeek Harness 的 super-agent 会话模式。**目标与 Timeline 管进度，worker 干活，验收后交付。**

[English](README.md) · 适用于 DSH `>= 0.3.0-rc.2`

## 它做什么

| 机制 | 落点 | 一句话 |
|---|---|---|
| 窄主编排 | `presets/chief/guard.mjs` | 主对话只读、派单、看进度；跑命令、读上下文、改项目文件都交给 worker；总管的 `cua_run_code` 在派发前被拒。 |
| 目标与任务表 | 原生 goal + Timeline | `create_goal` 记长目标；`timeline_tree` / `timeline_tasks` 拆交付物、记状态。 |
| 验收 | 人格规则 + fresh subagent | 小件和有脚本门禁的常规开发由总管自验，其余独立验收；通过前不说「完成」。 |
| 省上下文 | 工具上限 + 默认新开 worker + 回传 | 默认新开 worker；只读需要的行段；worker 回传只给结果、证据、风险和下一步。 |

总管不要求你维护任务文档：当前目标和 Timeline 树就是工作状态。暂停时把下一步留在任务 note，不写交班条。

## 怎么用

1. 在 **插件 → 更多 → Timeline** 启用 DSH 自带的 Timeline；它在当前 profile 默认替换 Todo。
2. 新建会话，在模式选择器里选 **总管模式**（preset id `chief`）。
3. 直接说你要的结果。

## 默认工作流

1. 一问一答的短问题直接答，不建目标或任务树。
2. 1–2 步或单个 worker 可收口的任务免建 Timeline 树，直接派单。多步工作先看当前有没有合适的 Timeline 树，有就复用。没有时用 `timeline_tree` 建一棵：顶层是交付物，子任务是步骤；用 `timeline_tasks` 在开始、完成、阻塞、范围变化时更新，尽量与派单合并在同一步批量更新，不逐轮抄写或单独空转。
3. 长目标（跨很多轮、等外部、需要系统继续推进）用 `create_goal` 写最终结果和完成线；普通多步任务只用 Timeline。两者不重复记同一份步骤。没有 Timeline 工具时才用 `todo_write` 回退。
4. 开工前把「交付什么、怎么算完成」写进顶层任务说明或 worker brief。派 `subagent` 执行，互不依赖的子任务同一轮并行派发；brief 指针化（写清目标、任务级别/类型、相关文件路径与行号、禁止项与验收标准，不粘贴大段源码或日志）。
5. 完成前验收：**主控自验**适用于两类，都必须可逆、不涉对外/发布/花钱/删除/改配置/密钥：(1) 原有小件——单个 worker、只动本地 1–2 个文件，每条标准都能用 `read` / `grep` / `glob` 直接核对；(2) 有确定性脚本门禁的常规开发——如 `npm run check`、`pytest`、`selftest.py` 等自动化测试/门禁退出码 0，改动范围清晰；执行 worker 回传命令、退出码和 `git diff --stat`，主控用 `read` / `grep` 抽查关键 diff 与测试命令即可自验，不再强制另开 fresh 独立验收员。**独立验收**保留用于设计/架构判断、跨模块行为回归、没有自动化门禁、范围扩大或拿不准，以及触碰对外/发布/花钱/删除/改配置/密钥的任务：派没参与执行的 fresh subagent，只做变更边界抽检、关键命令复跑与逐条核对完成线，结果按「阻断项」与「非阻断微瑕」分级回 PASS/FAIL 与证据。核心功能/数字复验通过后，非阻断微瑕不再重开独立验收；未通过按下面的复用边界返工，同一任务验收返工满 2 轮未收口停下请用户裁决；范围变大或出现代码行为变更时升级独立验收。
6. 验收结论与证据记进 Timeline 任务 note，再回给用户：结果、验收结论与证据位置、剩余风险、需要用户决定的事。

## 默认新开 worker

默认新开 `subagent`。`send_message` 只用于三种续接：运行中补要求、同一任务缺陷发回原 worker 返工、同一未完成线程续做。worker 已交付后进入下一阶段、换角色或范围变化时，一律新开 fresh `subagent`，brief 附产物路径、已验收结论、剩余问题和验收标准。独立验收不复用原验收员；`subagent_fork` 默认不用，只在确实需要主会话上下文的短续做时使用。

## 默认不写案卷

不建 mission、契约、ledger、验收回执、evidence 目录或收口摘要，也不默认创建 `.dsh/chief/`。只有两种例外：

- 用户明确说「记住」：把那一句写进 `.dsh/chief/notes.md`。
- 确实要在新会话接着办：写 `.dsh/chief/next.md`，最多 10 行，只写结果、下一步、阻塞；用户在新会话说「继续」时再读。

第一次写 `.dsh/chief/**` 前先写 `.dsh/chief/.gitignore`（一行 `*`）。涉 git 的 worker brief 要求按明确路径 `git add`，禁止 `git add .`、`git add -A`、`git add -f .dsh/chief`，提交前确认暂存清单没有 `.dsh/`。

## 模型路由（默认 opencode-go，Antigravity 仅升级）

- **默认主力**：绝大多数实现、修复、测试、重构、资料整理、检索和验收派原生 `subagent`（`provider: "dsh-opencode-go"`）：常规多步任务默认 `deepseek-v4.1-flash`，边界清楚、风险低、上下文较少的轻量/批量任务用 `hy4-flash`。
- **第一级升级 `fast`（仅总管主对话触发）**：具体的技术难题，原生模型已认真尝试 1–2 次仍未解决，或问题涉及疑难并发、性能、安全、陌生协议、复杂 API 行为时，才用 `antigravity(slot: "fast")`（当前 `gemini-helium` + `medium`）。默认沿用 `mode: "auto"`，不要传 `mode: "plan"`；允许它在当前工作区直接定位、修改文件并运行必要验证。
- **第二级升级 `deep`（仅总管主对话触发）**：用户明确要求方案、规划、设计、架构/方案评审，或存在明显架构不确定性、跨模块根因难定位、需要设计方案、做重大取舍或高风险评审时，从一开始直接派 `antigravity(slot: "deep")`（当前 `gemini-4-neon` + `high`），不先走 `fast`。默认沿用 `mode: "auto"`，不要传 `mode: "plan"`；允许它按任务需要直接修改文件并运行验证，不附加默认只读限制；仅当用户明确要求只看方案、不要改文件时才在 prompt 中要求不改。
- **预算、brief 与验收**：每个用户目标默认最多 2 次 Antigravity 委派（`fast` 与 `deep` 合计），同一时间默认只运行 1 个；需要更多或并行时先征求用户同意。不要因为任务大、文件多、上下文长就升级，这些优先拆成原生任务，Antigravity 不承担常规批量工作。委派 brief 必须自包含：工作目录、相关文件、已有尝试与证据、目标、验收方式。Antigravity 子代理可直接在当前工作区改动并验证，完成后按用户任务正常验收；需要返工时由总管重新委派。

## 主对话保留的工具

白名单在 `presets/chief/guard.mjs`（并可在 `cordis.patch.yml` 的 `keep` 追加），按 agent 自己的 scope 收窄：

- 只读核对：`read` `grep` `glob`
- 派单与模型选择：`subagent` `subagent_fork` `send_message` `list_agents` `list_subagent_models` `interrupt_agent` `workflow`；`cordis.patch.yml` 追加 `antigravity` `list_antigravity_models`
- 后台恢复：`job_list` `job_output` `job_kill`
- 进度：`timeline_tree` `timeline_tasks` `timeline_pull` `timeline_read` `timeline_reply`、`create_goal` `get_goal` `update_goal`、`todo_write`（回退）
- 交互：`ask_user_question` `present` `skill` `exit_plan_mode`
- 直接写文件：`write` `edit`，只用于上面两种备注例外

`wait_agent` 刻意不在白名单里：它会挡住主对话下一步入站消息。派完单还有独立的事就接着做，没有就结束回合；worker 完成会开新回合，期间照常处理用户消息。`cua_run_code` 同理对总管禁用：不能用定时器等待、轮询或跑 shell。

worker 是同一 preset 下的兄弟 scope，保留完整工具面，包括 `cua_run_code`。总管 `write` / `edit` 的路径限制也在 `tools/pre-execute` 派发前做机制校验：只放行 `.dsh/chief/.gitignore`、`.dsh/chief/notes.md`、`.dsh/chief/next.md` 三个例外（按当前 cwd 解析成绝对路径后精确匹配），其余路径拒绝并提示项目文件一律派 worker 修改。工具面收窄也是机制。已知 `cua_run_code` 在 dsh-cua 私有子 scope 注册，`tools.restrict()` 摘不掉，仍会出现在工具 schema 和请求头里；守卫改为在 `tools/pre-execute` 派发前拒绝总管调用，不是从请求头移除。worker 和其他 preset 不受影响。

## 上下文上限与 worker 回传

`cordis.patch.yml` 的配置同时作用于总管和同一 preset 的 worker：

| 工具 | 配置 | 单次上限 |
|---|---|---:|
| `read` | `readLimit` / `readMaxBytes` | 500 行 / 32,000 字符 |
| `grep` | `grepMaxMatches` / `grepMaxLineBytes` | 60 条 / 每条 1,000 字符 |
| `glob` | `globMaxResults` | 60 条 |
| `tool-result-pruner` | `thresholdChars` / `head` / `tail` | 16,384 / 8,192 / 2,048 字符 |

每个 worker brief 末尾附「回传约定」：只写结果、关键证据（路径:行号或命令与数值）、剩余风险、下一步；不复述过程。不设回传字数上限，按证据需要写清楚，不要为压缩字数反复改写或删证据。要读更多用 `offset` 续读，长输出交给 worker 自己处理。

## 安装与生效

- 用 DSH 的 `plugin_manager` 的 `install_bundle`，target 指向本目录；或让总管对话代装。
- 安装会挂进 `desktop` profile 的 bundle 层。新 preset 出现在**新建会话**的模式选择器里；已存在的会话保留原来的组合。
- 生效依赖 `agentPresets` 注册表（desktop/web profile 自带）。装载失败时该 preset 留在名册里带诊断。
- 本 MVP 的 `cordis.patch.yml` 用绝对路径 `/Users/sugar/dsh-test/dsh-chief/presets/chief/guard.mjs`；仓库搬走后改这一处。
- Timeline 可由 profile 自带；没启用时总管退回 `todo_write`。preset 改动对新建会话生效，旧会话保留原组合。
- 实测（DSH 0.3.0-rc.4）：人格和 guard 改动对已经运行的 Desktop 宿主可能仍是旧缓存，新建会话也不会重载 raw `guard.mjs`；`plugin_manager set_bundle` 会返回 `restart-required: unmanaged-plugin`。升级 `dsh-chief` 后重启 DSH，再新开总管会话；隔离的新进程已实测加载新 guard。

## 验证

```sh
npm run check
# CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief
# CHIEF-GUARD-TEST-OK 15 scenarios
```

检查覆盖 preset 关键项、Timeline 工具放行、回退、工具上限、已删技能无引用、guard 语法、`cua_run_code` 的 pre-execute 拒绝与 15 个 mock 场景。实测记录见 [docs/VERIFY.md](docs/VERIFY.md)。

## 边界

- 工作状态默认只在当前会话的目标/Timeline 里；新会话不会自动看到旧会话的树。要跨会话，用 fork，或只写一张 `next.md` 继续卡。
- 没有自动定时推进，也没有 UI 面板或 `/待决` 命令。
- 不默认记录长期记忆；只有用户明确说「记住」才写 `notes.md`。

## 许可

MIT，见 [LICENSE](LICENSE)。
