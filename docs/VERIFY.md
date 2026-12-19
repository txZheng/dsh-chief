# 验证记录

## 2026-12-19 · 默认新开 worker、仅同任务续接

### 依据（measured）

- 总管真实会话 `session-5660d7fc-afad-4238-b4a9-b01fb6657c2f`：17 个子代理，`send_message` 26 次，9 个子代理被复用；复用最多的一名累计 7 条 lead 消息（1 条初始 + 6 条续发）。
- 这 9 个子代理首次收到续发消息后的首个 assistant step，prompt 上下文（`input + cacheRead + cacheWrite`）为 34,673–167,115 tokens；8 个未复用子代理首步为 28,298–30,502 tokens。
- 复用者峰值上下文最高 612,418 tokens（真机验收），后端 worker 208,362 tokens；未复用 fresh 子代理峰值为 39,523–178,691 tokens，重任务本身也会堆上下文。
- 9 个复用子代理合计 618/768 个 assistant step、89.75M/100.67M `totalTokens`（含 cacheRead）。复用者承担任务更重，不能把差额全归因于复用。

### 规则与静态验证（measured）

- `cordis.patch.yml` 人格改为“默认新开 worker，不默认续接旧 worker”：`send_message` 仅用于运行中补要求、同一任务的缺陷发回原 worker 返工、同一未完成线程续做；worker 已交付后进入下一阶段、换角色或范围变化时新开 `subagent`；`subagent_fork` 默认不用；独立验收不复用原验收员。删除旧句「用于补要求或查看已有 worker」和「失败发回原 worker 返工，范围变大就升级为独立验收」。人格从 1,943 字符变为 2,139 字符。
- `scripts/check.mjs` 新增 9 条人格规则检查、2 条旧规则禁止项、7 条中文 README 检查、7 条 DESIGN 检查与 7 条英文 README 检查。改实现前 `node scripts/check.mjs` exit 1；共 32 条红灯，其中人格缺失 9 条、旧规则命中 2 条、文档缺失 21 条。
- 改后 `npm run check` exit 0：`CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief`、`CHIEF-GUARD-TEST-OK 6 scenarios`；`git diff --check` exit 0；处理 `!!js` 标签后 YAML 可解析，人格 35 行、2,139 字符。

### 未覆盖

- 本轮未新建真机会话复测真实模型是否按新规则执行；现有证据为真实会话日志、静态检查、YAML 解析与既有 guard 回归。新人格按既有装载方式对新建会话生效。

## 2026-12-18 · 移除 worker 回传字数上限

### 现象与证据（measured）

- 会话 `session-5660d7fc-afad-4238-b4a9-b01fb6657c2f` 的主会话 `system/message seq 14` 写有「最终回复 ≤1,500 字符（验收员 ≤2,000）……回传超长就让它改短」。主会话随后在 `subagent` / `send_message` 的 14 次调用中继续附上字数限制。
- 子代理 `p1-data-scout`（`session-99144b1b-1172-4ba1-91c7-36e54a27b1e9`）共 43 个 assistant step、reasoning 105,488 字符；其中 19 个 step 调用 `wc -m` 反复统计回传草稿字数（turn 1 的 step 15–23 连续 9 步）。这 19 步的 reasoning 63,680 字符，占该子代理全部 reasoning 的约 60%。
- 该子代理第一次 `send_message` 最终回传 2,576 字符，仍高于 1,500；第二轮在 ≤1,800 的要求下最终回传 1,918 字符。推理中多次出现「way over 1500」「Need cut…」等为字数反复改写的内容。
- 其余 6 个子代理的 reasoning 中也有为字数上限压缩报告的记录，但未调用 `wc -m`。

### 修复与静态验证（measured）

- `cordis.patch.yml` 的「回传约定」删除固定字符上限和「回传超长就让它改短」，保留结果、证据、风险、下一步的结构要求，并写明不设字数上限、不为压缩字数反复改写或删证据。人格从 1,951 字符变为 1,943 字符；YAML 可解析。
- `scripts/check.mjs` 改为要求新约定，并禁止 `cordis.patch.yml`、`README.md`、`README.zh.md`、`docs/DESIGN.md` 再出现旧上限文本。改实现前检查红灯：缺 2 条新规则，7 条旧上限命中（patch 3 处、三份文档各 1 处）。
- 改后 `npm run check` → `CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief`、`CHIEF-GUARD-TEST-OK 6 scenarios`；`git diff --check` exit 0。

### 未覆盖

- 本轮没有新建真机会话复测真实模型行为；现有证据是既有会话日志、静态检查与 YAML 解析。新人格按既有装载方式对新建会话生效。

## 2026-12-18 · v0.3.0 轻量化

运行环境：DSH `0.3.0-rc.4`，profile `desktop`，macOS。自动检查与一次真实模型会话。

### 自动检查（measured）

先把验收脚本改成新口径：`scripts/guard.test.mjs` 新增 `testTimelineToolsKept`，`scripts/check.mjs` 要求 Timeline 工具保留、强制案卷路径与三份旧技能不再出现。改实现前跑出红灯：

- `node scripts/check.mjs` → exit 1，报旧 skills / 旧流程仍在，`guard.mjs` 缺 `timeline_*`。
- `node scripts/guard.test.mjs` → exit 1；新场景期望只 deny `bash`、`plugin_manager`，实际把 `timeline_tree`、`timeline_tasks`、`timeline_pull`、`timeline_read`、`timeline_reply` 也 deny 了。

实现后：

```text
$ npm run check
CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief
CHIEF-GUARD-TEST-OK 6 scenarios
```

检查项：package bundle 入口、preset/guard 锚点、Timeline 五工具放行、`todo_write` 仅无 Timeline 时回退、`wait_agent` 仍摘除、上下文上限、旧技能/旧案卷路径清空、双语文档覆盖 Timeline、场景数对齐、guard 语法。

结构解析：

- `cordis.patch.yml` 的 YAML 可解析（处理 `!!js` 标签后）；人格 1,951 字符，v0.2 为 2,792。
- 仓库当前无 `skills/`；三份技能合计 14,399 字节从常规流程移除。`package.json` 版本 `0.3.0`，description 同步为 Timeline 工作流。
- `git diff --check` exit 0。
- 用临时 `DSH_HOME` 内一份 headless profile 加挂 `dsh-chief` 与 `@deepseek-ai/dsh-timeline`，跑 `dsh --profile smoke --dump-config`：exit 0，组合配置第 469 行起是新的「默认不写案卷」人格，未出现旧技能；组合后的 desktop profile CLI 被入口拒绝（Electron 独占），不影响插件配置解析。

### 真机（2026-12-18 19:39–19:40）[measured]

没有重启运行中的 app，直接新建「总管模式」会话，cwd `/Users/sugar/dsh-test`，主会话 `session-99bef604-9631-496f-be7e-2611807660e3`。输入：

> 测试轻量工作流：只读检查 /Users/sugar/dsh-test/dsh-chief/README.zh.md 是否说明了 Timeline 工作流和默认不写案卷。请按你的默认流程推进并派 worker 执行，验收后把结论写回任务。不要修改任何文件，也不要创建 .dsh/chief。4 行内回复。

- 新会话 `request/header`：26 个工具，含五个 `timeline_*`；`todo_write` 被 Timeline 隐藏；没有 `bash`、`wait_agent`；`create_goal`、`write`、`edit` 仍在。`system/message` 含「默认不写案卷」，不含已删的 `chief-contract`。新会话在**未重启 app**时加载到了新人格。
- 主会话实际调用：`timeline_tree` → `timeline_tasks` → `read` → `subagent` → `timeline_tasks` → `read` → `timeline_tasks` → `timeline_pull`（中间另有 `skill` 和只读 `glob`）。建树 `tree-83e55d52da102026`，顶层任务 `verify-readme` 下先派 `inspect-readme`，完成后加子项 `accept-readme` 并把 PASS 证据写进 note。
- worker 会话 `3adda2c3-5adf-4fbb-92d4-a01fb9c14426`，`delegationDepth=1`；59 个工具，含 `bash`、`wait_agent`，不向 worker 暴露 Timeline 工具；实际只调用 `skill` 与 `read`。它回传两项均为「是」并给了行号证据。
- 总管在 worker 返回后自己 `read` 原文复核，记 `PASS（总管自验）`，最终 4 行写给用户；Timeline 侧栏显示「1 个子代理」、100%，子任务已完成。整个过程主/worker 未调用 `write`、`edit` 或 `bash`；没有新 `.dsh/chief` 文件（原有旧 smoke 文件的 mtime 均早于本次测试，`find -newermt '2026-12-18 19:35:00'` 为空）。

未覆盖：独立验收分支（本次是只读小件自验）、`notes.md` / `next.md` 两个落盘例外、真实多文件代码交付。已知 `cua_run_code` 仍出现在主会话工具里，本轮没有调用。
