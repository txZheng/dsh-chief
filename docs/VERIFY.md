# 验证记录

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
