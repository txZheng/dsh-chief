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

## 8. 2026-12-17：上下文上限与 worker 回传约定 [measured；真机复测见第 11 节]

起因：chief 主会话 `session-349e01b2…`（`/Users/sugar/功率预测`）14 轮 83 步，17,865 → 218,853 token。
按日志字符拆：工具结果 34.5%（read 37 次 138,977 字符）、reasoning 29.3%、工具入参 14.2%、worker 消息 8.1%。默认压缩阈值按该配置算为 550,464 token，触发时还留 98,560 原文。用户决定不动自动压缩，改为压读入上限并约定 worker 回传。

- `cordis.patch.yml`：`tool-fs` 加 `readLimit: 200`、`readMaxBytes: 8000`；`tool-fs-search` 加 `grepMaxMatches: 60`、`grepMaxLineBytes: 1000`、`globMaxResults: 60`。preset 级配置，worker 同受（可用 `offset` 或 `bash`）。
- 人格硬规矩第 7 条 + `chief-contract` + `chief-verify`：worker 回传 ≤1,500 字符（验收员 ≤2,000），长论据写证据文件，回传只给结果、路径:行号、风险与下一步。
- `scripts/check.mjs` 加配置值与技能约定的断言。

静态：`npm run check` → `CHIEF-CHECK-OK`、`CHIEF-GUARD-TEST-OK 5 scenarios`（exit 0）；PyYAML 解析得到 `tool-fs {'readLimit': 200, 'readMaxBytes': 8000}` 与 `tool-fs-search {'sampleOverCapGlobResults': False, 'grepMaxMatches': 60, 'grepMaxLineBytes': 1000, 'globMaxResults': 60}`。

真机复测（见第 11 节）：重启后的 chief 会话 `request/header` 中，read 的 `limit` 描述为 “Defaults to 200”，grep 为 “up to 60 matches”，glob 为 “up to 60 paths”；worker brief 带「回传约定」，回传 600 字符。未触发 `readMaxBytes` 8,000 / `grepMaxLineBytes` 1,000 的超限样例。

## 9. 2026-12-17：验收分级 [measured；真机复测见第 11 节]

起因：硬规矩 2 无条件要求 fresh subagent 验收，小任务也走「干活 + 独立验收」两趟。上一轮 chief 主会话 9 次 `subagent` 派单里有 3 次是独立验收员（`独立验收…` 描述）。

- `cordis.patch.yml` 硬规矩 2：按契约「验收方式」分档。小件（单 worker、本地 1–2 个文件、可逆、不涉及对外/发布/花钱/删除/改配置/密钥、每条标准可用 `read` / `grep` / `glob` 核对）由总管自验；其余派 fresh subagent 独立验收。未通过不说「完成」。
- `chief-contract` 模板加「验收方式」，规则 7 规定不写或拿不准按独立验收，以及升级条件。
- `chief-verify` 分为「自验（小件）」与「独立验收（其余）」；自验也要读产物与 worker 证据、逐条写回执，FAIL 照样返工。`chief-handover` 结案要求有回执。
- `scripts/check.mjs` 加验收分级的静态断言；README 双语、DESIGN 已同步。

静态：`npm run check` → `CHIEF-CHECK-OK`、`CHIEF-GUARD-TEST-OK 5 scenarios`（exit 0）；PyYAML 解析出人格硬规矩 2 的新分档文本。真机复测（见第 11 节）：小件走「自验」、只派 1 个 worker、无独立验收员；多文件/代码改动走独立验收的分支本轮未触发。

## 10. 2026-12-17：案卷不进 git [measured；真机复测见第 11 节]

风险实测：`/Users/sugar/功率预测/.agents/worktrees/dsh-349e01b2-baeb`（chief 主会话 worktree）的 `git status --short` 曾出现 `?? .dsh/`；`git ls-files .dsh` 为 0 行。

改动：

- `cordis.patch.yml` 人格硬规矩 8：第一次写 `.dsh/chief/**` 前先写 `.dsh/chief/.gitignore`（一行 `*`，自忽略）；涉 git 的 brief 禁止 `git add .` / `git add -A` / `git add -f .dsh/chief`，提交前查 `git status --short` 与 `git diff --cached --name-only` 没有 `.dsh/`。
- `chief-contract`：路径节写入自忽略要求；新增「涉 git 的派单附注」。
- `scripts/check.mjs` 加断言；README 双语、DESIGN 同步。
- 已给上述 worktree 补 `.dsh/chief/.gitignore`（内容 `*\n`，`od` 为 `2a 0a`）。

复测：

- `git check-ignore -v` 对 `.dsh/chief/.gitignore`、`ledger.md`、`missions/2026-12-17-phase7-docs-wrap.md` 都命中 `.dsh/chief/.gitignore:1:*`。
- `git status --short | grep -c '.dsh'` → 0；`git ls-files .dsh | wc -l` → 0。
- 临时 git 仓库：写 `.dsh/chief/.gitignore` 前 `git status` 显示 `?? .dsh/`；写后 chief 目录不再出现，`git add -A` 未 stage `.dsh/chief` 下任何文件；同级 `.dsh/skills/demo/SKILL.md` 仍正常显示（范围只限 chief）。
- `npm run check` → `CHIEF-CHECK-OK`、`CHIEF-GUARD-TEST-OK 5 scenarios`（exit 0）；`git diff --check` exit 0。

真机复测（见第 11 节）：chief 第一次写案卷前先 `read` `.dsh/chief/.gitignore`（not found），再用 `write` 写入一行 `*`，之后才写契约与派单。涉 git brief 的禁止参数本轮未触发（该任务不做 git）；`dsh-test` 不是 git 仓库，忽略行为靠临时 git 仓库复测。

## 11. 2026-12-17：重启后真机复测（小件自验 + 案卷自忽略 + 上限）[measured]

会话：`session-e7519712-135c-4fa0-bb63-41009d01a84f`（cwd `/Users/sugar/dsh-test`，`agentPreset: chief`）。
第一次尝试在 14:20 的 turn 1 step 5 被网络 `ECONNRESET` 打断（重试 5 次，14:21:46 `turn/end` 为 TRANSPORT），只走到读 `ledger.md` 与 3 个技能；用户网络恢复后发「继续」，turn 2、3 均 `completed`。

- 装载：该会话 `system/message` 含新人格硬规矩 2（验收分级）、7（回传约定）、8（案卷自忽略 + 涉 git 约束）；`request/header` 21 个工具、无 `wait_agent`。
- 上限：`request/header` 中 read 的 `limit` 描述为 `Maximum number of lines to return. Defaults to 200.`；grep 描述 `Returns up to 60 matches`；glob 描述 `Returns up to 60 paths`。
- 案卷自忽略：chief 先 `read` `.dsh/chief/.gitignore`（seq 82，报 not found），随后 `write` 该文件内容 `*\n`（seq 98，`od` 为 `2a 0a`），之后才写契约（seq 103）与派单（seq 108）。
- 契约：`skills` 三份均加载；`.dsh/chief/missions/2026-12-17-smoke-selfverify.md` 含 `# 验收方式` 写 `自验`，A1（文件存在）与 A2（恰一行 `chief-ok-20261217`，无多余空行）。
- 派单：全程只有 1 次 `subagent` 调用（worker `resend-writer`），没有独立验收员。worker brief 带「回传约定」（≤1,500 字符、长论据写证据文件）；worker 的 agent-message 实测 600 字符；证据文件 `.dsh/chief/evidence/2026-12-17-smoke-selfverify/writer.md` 存在。
- 自验：worker 回报后，总管自己调用 `glob`（seq 128）、`read`（133）、`grep '^chief-ok-20261217$'`（138）与 `grep '^$'`（143，无匹配）；随后 `edit` 写回 `status: done`、勾选 A1/A2、写「验收回执：自验；验收员：总管；PASS 2/2」与交班条、结案行，最后 `read` 复核契约（seq 171）。
- 产物：`.dsh/chief/smoke/chief-resend-20261217.txt` 为 18 字节 `chief-ok-20261217\n`；最终回复在 4 行内给出结果、验收方式与证据位置、剩余风险、待决。
- 未触发项：`readMaxBytes` 8,000 字符与 `grepMaxLineBytes` 1,000 字符未遇到超限输入；独立验收分支（多文件/代码改动）与涉 git worker 的禁止参数本轮未跑。`dsh-test` 不是 git 仓库，忽略规则的实际 `git status` 效果在临时 git 仓库验证（见第 10 节）。

## 12. 2026-12-18：案卷清理约束 [measured；未做真机复测]

起因：用户问「一个项目或阶段完成后 chief 会留下很多文档，是不是应该有清理约束」，并选定口径 A：结案清证据，阶段收口并案卷。

现状实测（`/Users/sugar/功率预测/.dsh/chief`）：762 个文件、约 53 MB；`evidence/` 747 个文件、54,316 KB，占总文件数 98.0%、占体积 99.7%；`missions/` 13 份全为 `done`（约 136 KB），`ledger.md` 约 12 KB。本次只加规则，未删除该目录的任何文件。

改动：

- `cordis.patch.yml` 人格硬规矩 9：结案清过程证据、阶段收口写一页摘要并删已并入的 mission 与证据；回执要能独立复查；清理只限 `.dsh/chief/**` 内列明路径；其他删除仍先问。
- `chief-handover`：新增「结案清证据」「阶段/项目收口」；旧证据目录名可能省日期前缀，先 `glob` 看实际目录；删除由清理 worker 按显式清单执行，回传 `test ! -e` 与文件数/体积；账本过期条目不再堆 archive。
- `chief-contract`：证据目录统一为 `.dsh/chief/evidence/<mission-id>/`；回传约定与说明写明它是结案后会删的草稿，交付物与唯一原始数据不能只放那里。
- `chief-verify`：验收回执要能独立成立，逐条证据写可复查落点（仓库文件:行号、交付物路径、commit，或命令与关键数值），不能只写「详见 evidence/…」；PASS 写完结案行后按 `chief-handover` 清理。
- `scripts/check.mjs`：加人格、三份技能、双 README 与 DESIGN 的清理规则断言；README 双语与 DESIGN 同步，文件树补 `closures/` 与 `evidence/`、去掉 `ledger-archive.md`。

静态验证：

- 新增断言先红：`npm run check` exit 1，失败项全是缺清理规则的关键词；实现后 exit 0，`CHIEF-CHECK-OK`、`CHIEF-GUARD-TEST-OK 5 scenarios`。
- PyYAML 解析 `cordis.patch.yml` 成功，人格 2,392 字符，含「9. 案卷清理」；`git diff --check` exit 0。

未验到：

- 未开新的 chief 会话做真机复测：没有触发「结案 → 派清理 worker → task 文件、ledger 与 evidence 的清理」完整流程，也没有阶段收口样例。
- 这是人格 + 技能 + 静态检查约束，没有守卫层强制；清理 worker 的删除正确性只有规则，不靠本轮脚本实测。
- 现有的 53 MB 证据未清理；要清需用户明确说收口，并按新规则先补可独立复查的回执与摘要。
