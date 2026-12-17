# 验证记录 — 2026-12-16

运行环境：DSH `0.3.0-rc.2`（`cordis_inspect` Runtime.getVersion 返回），profile `desktop`，macOS。
所有 [measured] 项都是本次安装后实测。

## 1. 静态检查 [measured]

```
$ node scripts/check.mjs
CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief

$ node --check presets/chief/guard.mjs
（exit 0）
```

`scripts/check.mjs` 检查：package.json 的 `dsh.bundle.patch`、patch 里的 preset id / 三个技能目录 / guard 路径、`keep` 的 `write edit wait_agent list_subagent_models`、技能 frontmatter、guard 语法。

## 2. 安装与名册 [measured]

- `plugin_manager install_bundle`，target `/Users/sugar/dsh-test/dsh-chief`：
  `stage=enable`, `enabled=true`, `application=applied`, `bundle=dsh-chief`, `version=0.1.0`, `warnings=[]`。
  profile 的依赖是 symlink：`~/.dsh/profiles/desktop/node_modules/dsh-chief -> /Users/sugar/dsh-test/dsh-chief`。
- `cordis_inspect` `Config.listConfigs`（name=`@deepseek-ai/dsh-agent-preset`）有 6 个条目，
  含 `include:preset-chief`。
- `plugin_manager list_plugins`（offset 228，limit 30）：`include:preset-chief` `enabled: true`, `fiberPhase: active`。
- GUI 新会话页的 Agent 预设下拉列出 **总管模式**，描述与 `cordis.patch.yml` 一致（不是 broken 占位）。
  选中后会话 UI 顶部显示「总管模式」，`agent-preset/selected` 事件数据为 `{ agentPreset: 'chief' }`。

## 3. 真机冒烟（一轮完整总管流程）[measured]

会话：`session-c7b5ed88-cc09-4a45-98fb-0cab200c8e78`，标题「总管模式冒烟测试文件交付」，cwd `/Users/sugar/dsh-test`。
输入是一句真实交办（不是 mock）：

> [总管模式冒烟测试] 在当前工作区生成 `.dsh/chief/smoke/hello.txt`，内容为一行 `chief-smoke-ok`。按总管模式走一遍：先读案卷，写契约到 `.dsh/chief/missions/2026-12-16-smoke.md`，派 worker 完成文件，再派 fresh 验收员核对，写回验收回执与交班条，四行以内汇报。

观察到的过程（来自该会话 `session.v4.jsonl.zstd` 的事件）：

1. 读 `.dsh/chief/ledger.md`、glob `.dsh/chief/missions/`；调用 `chief-contract` 技能。
2. 用 `write` 写契约 `2026-12-16-smoke.md`（初始 36 行）：两条冻结验收标准 A1「普通文件」、A2「15 字节 / 1 行 / 仅 ASCII + 结尾 LF / 无 BOM、CR、空白」。
3. `subagent` 派 `smoke-writer`（child `765f92f8…`，fresh 上下文）。
4. worker 写产物；总管写回进度后结束回合，等 worker 完成通知。
5. 派 `smoke-verifier`（child `27dc6ad8…`，另一 fresh `subagent`，不是 writer）逐条核对；
   验收员给出 PASS 2/2、证据（`stat`、`wc -c`、`od`、`cmp` 退出码）与三类反例（附加 X / 去 LF / CRLF 均 `cmp` 退出 1）。
6. 总管用 `read` 抽验产物，`edit` 回写验收回执、交班条、`status: done`、结案行，并在 ledger 追加一条规矩。
7. 最终回复 4 行：结果 / 验收证据 / 风险 / 待决。

产物的直接复测（本次验证者在 shell 里）：

- `.dsh/chief/smoke/hello.txt`：15 字节，`xxd` 为 `63 68 69 65 66 2d 73 6d 6f 6b 65 2d 6f 6b 0a`。
- `.dsh/chief/missions/2026-12-16-smoke.md`：`status: done`，A1/A2 PASS 回执，交班条，结案行「验收 2/2」。
- `.dsh/chief/ledger.md`：多了一条 `[2026-12-16] 规矩：总管只直接写 .dsh/chief/** 案卷；工作区其他文件派 worker 写…`。

## 4. 工具面测量 [measured]

从各会话 `request/header` 的 `tools[].name` 数：

| 会话 | 工具数 | 备注 |
|---|---:|---|
| 总管主对话 `c7b5ed88…` | 23 | 含 `read/grep/glob`、`subagent/subagent_fork`、`write/edit`、`todo/goal/present/skill/workflow` 等 |
| `smoke-writer` `765f92f8…` | 60 | 含 `bash`、`apply_patch`、`web_search`、`plugin_manager`、两套 MCP 等 |
| `smoke-verifier` `27dc6ad8…` | 60 | 与 writer 的工具面逐名相同 |

总管被摘掉的 37 个名字（`worker 集 − 总管集`）含：
`bash`, `apply_patch`, `web_search`, `web_fetch`, `read_image`, `plugin_manager`, `cordis_inspect`,
`paper_preflight`, `research_check`, `sidebar_open`, `enter_worktree`, `exit_worktree`,
以及全部 `mcp__power__*` 与 `mcp__zhuanbao__*`。
`main 集 − worker 集` 为空。总管系统消息里含 `你是「总管模式」的总管`。

### 已知漏网（v0 未修）

`cua_run_code` 仍在总管的 23 个工具里。原因是 `@deepseek-ai/dsh-cua` 在 agent 的子 scope 上注册
`cua_run_code`（`src/tool-registration.ts` 的 `createScope(agent.ctx, agent)`）；`tools.restrict()`
只能过滤继承面，摘不掉已在该 scope 内注册的名字。守卫的 `sync()` 会记录 scope-local 不可摘的告警。
v1 要补一个针对 cua 子 scope 的限制或给 cua 的 preset 分支加 chief 识别。本轮冒烟里总管没有调用它。

## 5. 重写 guard 的复测（2026-12-16，独立实现）[measured]

`presets/chief/guard.mjs` 已改为本仓库独立实现；旧文件（改编自 dsh-multitask）与第三方 LICENSE 已删除。
`npm run check` 输出 `CHIEF-CHECK-OK` 与 `CHIEF-GUARD-TEST-OK 4 scenarios`。mock 场景覆盖：总管收窄、子代理与别的 preset 不收窄、`tools/change` 自触发不会重复 `restrict`、新注册工具会补进 deny、切走时解除限制 / 切回再装、live preset 读不到时用 session recorded preset、dispose 解除、`enabled:false` 不动。

临时真机 Host（web profile，端口 55677，app 自带的 0.3.0-rc.2 CLI 启动）：

- `session/create` `{cwd:"/Users/sugar/dsh-test", agentPreset:"chief"}` → 成功，`session-7094e464-40b8-4899-91e4-6acc84bee977`。
- 发送「只回复 OK」→ 主会话 `request/header` 有 **22 个工具**，不含 `bash`、`web_search`、`apply_patch`；回复 `OK`。
- 再让主会话派一个 fresh `subagent`（只回 `worker-ok`）→ child `1a6e4a74-519b-47cf-a137-909d14c429e2` 的 `request/header` 有 **29 个工具**，含 `bash`、`apply_patch`、`web_search`、`plugin_manager`；主会话保持 22。web profile 没有 cua / MCP，所以这里 29 与 desktop 的 60 不可直接对比。
- 这一步证明重写后的 guard 在真机装载并真正收窄；mock 之外的切 preset 释放未真机复测。

**桌面 app 的当前内存里仍是旧 guard**：改文件后 HMR 没刷新 preset 描述，走 `plugin_manager set_bundle` 返回 `restart-required`。桌面 profile 的 bundle 已恢复为 enabled，重启后会加载新 guard；desktop 上重写版的真机冒烟还没跑（重启后做）。

## 6. 没验到的

- 没有真实模型的多轮续接 / 跨会话接手测试（只跑了一轮完整流程）。
- 没有测「用户跳过决策卡 -> 按默认推进」，也没有测超时定时推进（v0 没做）。
- 没有测上下文压缩后依契约续作；契约文件能跨会话保存是实测的（文件在），自动读回只是人格指令。
- 没有做 UI 面板、`/案卷` 命令（v0 边界）。
- `write/edit 只改 .dsh/chief/**` 只有人格约束：本轮主对话确实只改了案卷，但守卫生效前没有路径拦截。

## 7. 2026-12-17，0.3.0-rc.3：去掉 wait_agent，验证派单不阻塞 [measured]

起因：总管工具面保留了 `wait_agent`，人格还建议用它跟进。`dsh-tool-subagent-control` 的文档写明它等当前调用者的下一步收件箱（默认 30 秒、最长 1 小时），把派单后的总管卡在一次工具调用里。

改动：`guard.mjs` 的 DEFAULT_KEEP、`cordis.patch.yml` 的 `chief-narrow.keep` 都去掉 `wait_agent`；人格第 6 条改成「派单不等待」：没事就结束回合、worker 完成会开会话，期间照常处理用户新消息。`scripts/check.mjs` 加断言、`scripts/guard.test.mjs` 加 `testWaitAgentWithheld`。

静态：`npm run check` → `CHIEF-CHECK-OK`，`CHIEF-GUARD-TEST-OK 5 scenarios`。

真机（0.3.0-rc.3，web profile 临时 Host，端口 55679；会话 `session-ad0ea43f-ebf1-4471-8a75-30382ad89111`，cwd `/tmp/chief-wait-test`）：

- 总管 `request/header`：**22 个工具，`wait_agent` 不在其中**（有 `bash`=false）。worker `82e85e64-6f8a-45fb-bdd8-aeea802cb075`：**30 个工具，含 `bash` 与 `wait_agent`**。
- 10:51:08 总管调用 `subagent`（worker `sleeper`，先 `sleep 25` 再写文件）；10:51:09 总管回复「已派出…本回合到此结束」，`turn/end completed`。
- 10:51:18 用户发第二条消息「在 worker 还没回来的这段时间，请立刻只回复四个字：pong-2…」；10:51:19 总管回复 `pong-2`，`turn/end completed`。worker 的 bash 10:51:11 开始、read 到 10:51:37，第二条消息在它完成前已处理完。
- 10:51:38 总管被 worker 的完成消息唤起（`turn/start`），10:51:39 `read` 产物并回报；10:51:44 结果：`sleeper-done`。

结论：总管派单后结束回合；在 worker 跑着时用户的第二条消息在 1 秒内得到回复；worker 完成后自动开启新回合。临时 Host 已停，web profile 的 dsh-chief 已移除，/tmp 测试目录已删。

注意：desktop app 的内存里还是改前的 preset（改文件后需重启 app 才能读到新工具面与新人设）。
