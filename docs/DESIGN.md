# 总管模式 · 设计（v0.3）

## 一句话

把结果交办给一个协调者：**目标和 Timeline 记进度，worker 干活，验收后交付**。工作过程不默认变成文档。

## v0.3 改了什么

v0.2 的硬规矩要求每个多步任务先在 `.dsh/chief/missions/` 写契约，每次暂停写交班条，验收写回执，结案再清证据、收口。三份技能合计 14.4 KB，总管人格 2,792 字符。实际使用中，读这些文档、维护这些文档、再核对它们占掉了不少回合，用户改用 dsh-multitask 时体感更快。

v0.3 撤掉强制案卷流程：

- 计划、进度和验收结果放回当前会话的 **目标 + Timeline 任务树**。
- 三份技能 `chief-contract` / `chief-handover` / `chief-verify` 删除；人格缩到 1,951 字符，流程直接写在人格里。
- 没有 mission、契约、账本、交班条、验收回执、evidence 或阶段收口。只有用户明确说「记住」才写 `notes.md`，确实要跨新会话才写 `next.md`。
- 窄主编排、风险分档验收、上下文上限与不设字数上限的 worker 结构化回传保留。

## 状态放哪里

| 内容 | 载体 | 跨会话 |
|---|---|---|
| 当前任务拆解、状态、进度说明、验收结论 | Timeline 任务树（`timeline_tree` / `timeline_tasks`） | 同会话重开可见；fork 继承 |
| 长目标的最终结果与完成线 | 原生 goal（`create_goal` / `get_goal` / `update_goal`） | 同会话 |
| 长期规矩和当前任务流程 | `cordis.patch.yml` 人格 | 随插件 |
| 用户明确要求记住的偏好 | `.dsh/chief/notes.md`（可选） | 是 |
| 确实要在新会话继续时的接手条 | `.dsh/chief/next.md`，≤10 行（可选） | 是 |

Timeline 树、任务说明和进度由 DSH 的会话日志保存，不再另写一份 Markdown 镜像。`todo_write` 只在没有 Timeline 工具时当回退；Timeline 默认启用时会隐藏它。

工作流：短问答直接答 → 多步工作复用或新建一棵树 → 把交付物和完成标准写进顶层任务说明或 brief → 派 worker（默认新开；仅运行中补要求、同一任务缺陷返工或同一未完成线程用 `send_message` 续接） → 验收并把结论写回任务 note → 回复用户。暂停时把下一步写进 note 就结束回合，不写交班条。

## 验收

完成前必须验收，未通过不许说「完成」；没有回执文件。

- **主控自验**：两类，都必须可逆、不涉对外/发布/花钱/删除/改配置/密钥。(1) 原有小件：单个 worker、本地 1–2 个文件，每条标准能用 `read` / `grep` / `glob` 直接核对，总管自己读产物逐条核对。(2) 有确定性脚本门禁的常规开发：如 `npm run check`、`pytest`、`selftest.py` 等自动化测试/门禁退出码 0、改动范围清晰；执行 worker 回传命令、退出码和 `git diff --stat`，总管用 `read` / `grep` 抽查关键 diff 与测试命令即可自验，不再强制另开 fresh 独立验收员。
- **独立验收**：保留用于设计/架构判断、跨模块行为回归、没有自动化门禁、范围扩大或拿不准，以及触碰对外/发布/花钱/删除/改配置/密钥的任务。派没参与执行的 fresh subagent，只做变更边界抽检、关键命令复跑与逐条核对完成线，结果按「阻断项」与「非阻断微瑕」分级回 PASS/FAIL 与证据。

结论和证据记录在 Timeline 任务的 note。同一任务的缺陷发回原 worker 返工；worker 已交付后进入下一阶段、换角色或范围变化时新开 fresh subagent。范围变大或出现代码行为变更时升级为独立验收，独立验收不复用原验收员。核心功能/数字复验通过后，非阻断微瑕不再重开独立验收（最小修正并只读核对即交付）；同一任务验收返工满 2 轮未收口停下向用户请裁决。

## 模型路由

默认派原生 `subagent`（`provider: "dsh-opencode-go"`：`deepseek-v4.1-flash` 常规默认、`hy4-flash` 轻量/批量）。第一级升级 `fast`：原生已认真尝试 1–2 次仍未解决的具体技术难题，或疑难并发、性能、安全、陌生协议、复杂 API 行为，才由总管主对话派 `antigravity(slot: "fast")`（当前 `gemini-helium` + `medium`），默认 `mode: "auto"`（不传 `mode: "plan"`），允许在当前工作区直接定位、修改文件并运行必要验证。第二级升级 `deep`：用户明确要方案、规划、设计、架构/方案评审，或存在明显架构不确定性、跨模块根因难定位、需要设计方案、重大取舍或高风险评审时，从一开始直接派 `antigravity(slot: "deep")`（当前 `gemini-4-neon` + `high`），不先走 `fast`；默认 `mode: "auto"`（不传 `mode: "plan"`），允许按任务需要直接改文件并验证，不附加默认只读限制，仅当用户明确只要方案、不要改文件时才在 prompt 中要求不改。每个用户目标默认最多 2 次 Antigravity 委派（`fast` 与 `deep` 合计）、同一时间默认只运行 1 个；brief 自包含（工作目录、相关文件、已有尝试与证据、目标、验收方式），完成后按用户任务正常验收，返工由总管重新委派。不因任务大、文件多、上下文长而升级，这些优先拆成原生任务，Antigravity 不承担常规批量工作。

## 守卫

`presets/chief/guard.mjs` 在总管自己的 agent scope 上做白名单收窄，worker 是同一 preset 下的兄弟 scope，保留完整工具面。

- 保留只读核对、委派、后台回收、用户交互、goal 与 Timeline 工具；`write` / `edit` 仅用于备注与继续卡两个例外。
- 保留 5 个 Timeline 工具（`timeline_tree` `timeline_tasks` `timeline_pull` `timeline_read` `timeline_reply`），以及回退的 `todo_write`。
- 不保留 `wait_agent`：它会阻塞主对话的下一步入站消息。派单后结束回合，worker 完成会开新回合。
- `tools.restrict` 重算有同步重入闸和 `tools/change` 监听；切 preset 或 dispose 时解除。
- `cua_run_code` 在 dsh-cua 私有子 scope 注册，`tools.restrict()` 摘不掉，仍可能出现在工具 schema/请求头。运行时守卫在 `tools/pre-execute` 派发前拒绝总管的 `cua_run_code` 调用（deny + 模型可读原因），其余调用 `next()` 放行；worker 与其他 preset 不受影响，切 preset 或 dispose 时守卫随之解除。这是派发前拒绝，不是从请求头移除。

总管 `write` / `edit` 的路径限制在 `tools/pre-execute` 派发前做机制校验：只放行 `.dsh/chief/.gitignore`、`.dsh/chief/notes.md`、`.dsh/chief/next.md` 三个例外（按当前 cwd 解析成绝对路径后精确匹配），其余路径拒绝并提示项目文件一律派 worker 修改；worker 与其他 preset 不受此限。工具面收窄同样由 guard 机制执行。

## 上下文

`cordis.patch.yml` 是 preset 级配置，总管和 worker 同受：`read` 500 行 / 32,000 字符；`grep` 60 条 / 每条 1,000 字符；`glob` 60 条；`tool-result-pruner` 阈值 `16,384`（`head: 8,192 / tail: 2,048`）。读长文件用 `offset` 继续；互不依赖子任务同轮并行派发，brief 指针化不粘贴大段源码，1–2 步小任务免建 Timeline 树且批量合并状态更新。

worker brief 末尾固定附回传约定：只写结果、关键证据（路径:行号或命令与数值）、剩余风险、下一步，不复述过程；不设字数上限，按内容需要写，不为压缩字数反复改写或删证据。长输出留在 worker 自己那边，不要求生成证据文件。

## 子代理复用

默认新开 `subagent`。`send_message` 只用于三种续接：运行中补要求、同一任务缺陷发回原 worker 返工、同一未完成线程续做。worker 已交付后进入下一阶段、换角色或范围变化时，一律新开 fresh `subagent`，brief 附产物路径、已验收结论、剩余问题和验收标准。独立验收不复用原验收员；`subagent_fork` 默认不用，只在确实需要主会话上下文的短续做时使用。不设固定复用次数上限。

2026-12-19 核对总管会话 `session-5660d7fc…`：17 个子代理中 9 个被复用，`send_message` 26 次；复用者首次收到续发消息时上下文已达 34,673–167,115 tokens，而 fresh 起步约 28,298–30,502 tokens；复用者峰值最高 612,418 tokens。复用者承担的任务也最重，因此 token 总量差额不能全归因于复用，但“已交付仍默认续接”的上下文累积风险已确认。

## 为什么这么切

| 决定 | 理由 | 代价 |
|---|---|---|
| Timeline 当默认任务表 | 语言模型本来就通过工具更新；DSH 负责持久化、UI 和 worker 进度汇报 | 需要 profile 启用 Timeline；否则退回 `todo_write` |
| 长目标才建 goal | 避免小任务多一层管理；长目标有系统自动续作 | 普通任务只有 Timeline 记录 |
| 不写契约/回执文件 | 删掉每任务两次写文件和整段读写；结果靠完成标准和验收保证 | 用户不能像读文档那样逐项审阅历史；会话日志里仍有记录 |
| 自验分流 + 保留独立验收 | 有确定性门禁的常规开发不再强制派验收员；设计判断与跨模块回归仍由 fresh subagent 核对 | 高风险或范围扩大的任务仍多派一次 worker |
| 默认不跨会话落盘 | 轻便优先；常态不读写案卷 | 新会话不自动知道旧树；用 fork、`next.md` 或后续插件解决 |

## 下一步（不在 v0.3）

- 自动注入跨会话继续条或把目标/Timeline 跨会话汇总；目前只有手动 `next.md`。
- `/结案`、面板、自动批办到期推进。
- 给 `write` / `edit` 加路径级强制，只允许两个备注例外。
