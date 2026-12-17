# dsh-chief — 总管模式

> 给 DeepSeek Harness 的 super-agent 会话模式（MVP）。你把结果交办，它负责办到可验收：**立契 → 派单 → 验收 → 交班**。

[English](README.md) · 适用于 DSH `>= 0.3.0-rc.2`

## 它多出来的四样东西

| 机制 | 落点 | 一句话 |
|---|---|---|
| 窄主编排 | `presets/chief/guard.mjs` | 主对话的工具面被机制性收窄。跑命令、读代码、搜网页、改项目文件都交给 worker。 |
| 契约 | `chief-contract` 技能 | 多步/跨会话/要交付物的事，先写一份 `.dsh/chief/missions/<slug>.md`，冻结验收标准。 |
| 验收 | `chief-verify` 技能 | 派没参与执行的 fresh subagent，按契约逐条核对并给证据；PASS 之前不算完成。 |
| 交班 | `chief-handover` 技能 | 每次暂停把「停在哪 / 下一步 / 卡在 / 待决」写回任务文件；案卷 `ledger.md` 跨会话记住规矩、决定与教训。 |

对比：`standard` 自己干；`dsh-multitask` 把重活派出去；总管还要求「验收通过」与「下次接着走」。

## 装好之后怎么用

1. 新建会话，在模式选择器里选 **总管模式**（preset id `chief`）。
2. 直接说你要的结果，例如「把下一期山西专报准备好，先给我看，别发」。
3. 主对话会先看 `.dsh/chief/ledger.md` 与未结任务。值得立项的请求会先写契约；一问一答的小事直接答。
4. 交付前它会派独立验收员；回给你「结果 + 验收证据 + 剩余风险 + 待你决定的事」。

案卷是工作区里的普通 Markdown，能看、能改、能删：

```
<workspace>/.dsh/chief/
  ledger.md                 长期规矩 / 已定的事 / 教训
  ledger-archive.md         账本溢出时归档（可选）
  missions/<slug>.md        每份任务的契约 + 进度 + 验收回执 + 交班条
```

## 主对话保留的工具（0.3.0-rc.3 的 web Host 上实测 22 个）

只读核对：`read` `grep` `glob`；委派：`subagent` `subagent_fork` `send_message` `list_agents` `list_subagent_models` `workflow`；回收：`job_list` `job_output` `job_kill`；交互与自管：`ask_user_question` `todo_write` `create_goal` `get_goal` `update_goal` `present` `skill`；案卷维护：`write` `edit`。
保留集里还写了 `interrupt_agent` 与 `exit_plan_mode`，但 0.3.0-rc.3 没把它们注册成工具。

其余工具由 `guard.mjs` 在 agent 自己的 scope 上摘掉（可见集 − 保留集）；装了两套 MCP、cua 等插件后还会多摘 37 个（`bash` `apply_patch` `web_search` `web_fetch` `plugin_manager` 等）。同一 web Host 上实测：主对话 22 个，worker 30 个（含 `bash` 与 `wait_agent`）；worker 是同一 preset 下的兄弟 scope，保留完整工具面。

**已知漏网**：`cua_run_code` 仍对主对话可见。`dsh-cua` 把它注册在 agent 的子 scope，`tools.restrict()` 摘不掉这种 scope-local 工具。本轮冒烟没有调用它；v1 要补。

**派单不阻塞**：`wait_agent` 不在总管的工具面里（worker 仍有）。总管派完 `subagent` 后，还有别的事就接着做，没有就结束本回合；worker 完成会开启新回合。这期间用户发来的新消息照常被处理，不需要等 worker。

## 安装与生效

- 用 DSH 的 `plugin_manager` 的 `install_bundle`，target 指向本目录；或让总管对话代装。
- 安装会挂进 `desktop` profile 的 bundle 层。新装的 preset 出现在**新建会话**的模式选择器里；已存在的会话保留它原来的组合。
- 生效依赖 `agentPresets` 注册表（desktop/web profile 自带）。装载失败时该 preset 会留在名册里带诊断，不会静默消失。
- 本 MVP 的 `cordis.patch.yml` 用绝对路径 `/Users/sugar/dsh-test/dsh-chief/...` 引用 guard 与 skills 目录；仓库整体搬走后要改这两处。

## MVP 边界（明确没做的）

- **没有自动注入**：新会话开头读 ledger 是主对话按人格指令做的第一次 `read`，不是宿主机钩子。`v1` 才会做宿主插件自动注入。
- **没有 `/案卷`、`/待决` 命令，没有面板**：`v1`。
- **没有批办到期自动推进**：`v2`。现在由 `ask_user_question` + 默认方案承载。
- **`write/edit 只许改 .dsh/chief/**` 是人格约束**，不是路径级机制强制；工具面收窄本身是机制。
- **没有专门的验收 worker provider**：验收员是一个 fresh `subagent` + 固定的验收简报。

这些边界都写在 `docs/DESIGN.md` 的「v0 为什么这样切」里。

## 验证

- `npm run check`：静态检查（必需文件、patch 关键行、技能 frontmatter、guard `node --check`）+ 4 个 guard mock 场景。
- 安装后用 `plugin_manager list_plugins` 确认 `preset-chief` 行为 `active`，并在新会话里做一次真机冒烟。
- 实测记录见 `docs/VERIFY.md`。

## 许可

MIT，见 [LICENSE](LICENSE)。`presets/chief/guard.mjs` 为本仓库独立实现，不含
dsh-multitask 的代码，也不 import 它；只使用 DSH 0.3.0-rc.2 的 agent 事件、
`tools.restrict` 与 agent-preset 注册表这几项公开扩展点。
