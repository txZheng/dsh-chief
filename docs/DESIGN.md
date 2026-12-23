# 总管模式 · 设计（v1.0）

## 一句话

把结果交办给一个高效的协调者：**总管亲自只读验真与派单，worker 干活，低摩擦验收交付**。

## v1.0 改了什么（解决慢与传话失真）

早期版本（v0.3–v0.5）把总管完全剥离了 `bash`、默认每步新开 fresh worker、默认多步必建 Timeline、且对发布/配置一刀切派事后独立验收员。真实会话审计暴露出四个主要耗时与质量瓶颈：
- 查一眼 `git status` 或跑一次 `npm run check` 都要冷启动一个 3 分钟 worker；总管没亲眼看过 diff 和报错，写出的 brief 既长又失真；
- 独立验收 worker 占比高达 45.5%，甚至在 `git push` 完成后还要开事后验收；
- 默认不复用 worker 带来大量 32.5K 冷启动税，而无上限复用又曾导致单 worker 滚到 61 万 tokens；
- 日常小任务频繁维护 Timeline 树造成大量空转回合。

v1.0 通过两项 `guard.mjs` 机制升级 + 人格减负彻底解决：

1. **总管只读/验真 `bash` 白名单（`tools/pre-execute` 强制）**：放行 `git status/diff/log/branch/tag -l`、`ls`、`npm run check/test`、`pytest`、`selftest.py`、`node --check` 等无副作用命令；写操作、git 提交/推送、重定向、命令替换、联网与安装一律拒绝并派 worker。总管 1 秒看清现状与验真，不再盲写 brief 或开侦察/事后验收 worker。
2. **单 worker `send_message` 续接硬上限（`maxSendPerWorker: 2`，`tools/pre-execute` 强制）**：同一任务短链路允许复用 worker 省冷启动，但第 3 次续接同一 worker 时直接拒绝并提示新开 fresh `subagent`，兼顾连贯性与上下文控制。
3. **默认不建 Timeline**：日常 1–4 步任务直接推进；仅超长/跨会话或 ≥4 阶段任务按需建树（无 Timeline 时退回 `todo_write`）。
4. **默认主控自验 + 2 轮止损**：执行 worker 自证 + 总管只读 `bash` 抽查即可交付；独立验收仅留给无门禁跨模块大改与高风险判断，按阻断项/非阻断微瑕分级，返工满 2 轮停下请用户裁决。

## 守卫机制（`presets/chief/guard.mjs`）

所有限制仅作用于 `chief` preset 的总管主对话，worker 与其他 preset 完全不受影响；切 preset 或 dispose 时自动解除：

1. **工具面收窄**：白名单保留只读核对、`bash`、委派、后台回收、按需 Timeline/goal、交互与受限 `write`/`edit`；刻意不保留 `wait_agent`。
2. **`cua_run_code` 派发前拒绝**：在 `tools/pre-execute` 拒绝总管调用（不移除请求头，仅运行期拦截）。
3. **`write` / `edit` 路径白名单**：在 `tools/pre-execute` 仅放行当前 cwd 下的 `.dsh/chief/.gitignore`、`.dsh/chief/notes.md`、`.dsh/chief/next.md`。
4. **`bash` 只读/验真命令白名单**：在 `tools/pre-execute` 引号感知逐段校验命令（放行无害 `2>/dev/null`、`2>&1` 与带路径 `python -m pytest`，禁止文件重定向与子 shell 语法）。
5. **`send_message` 复用硬上限**：在 `tools/pre-execute` 按 `(coordinator, workerName)` 计数，默认上限 2 次。
6. **`antigravity` 禁用 `mode: "plan"`**：在 `tools/pre-execute` 拦截 `mode: "plan"`，要求省略 `mode` 或使用 `mode: "auto"`。

## 上下文与模型路由

- `cordis.patch.yml` 是 preset 级配置，总管和 worker 同受：`read` 500 行 / 32,000 字符；`grep` 60 条 / 每条 1,000 字符；`glob` 60 条；`tool-result-pruner` 阈值 `16,384`（`head: 8,192 / tail: 2,048`）。
- worker brief 末尾固定附回传约定：只写结果、关键证据、剩余风险、下一步，不设字数上限。
- **模型路由（按实时配额动态分档）**：总管可通过只读 `bash` 跑 `agy usage` 查实时余额。配额充裕（5h ≥ 30% 且周剩余 ≥ 30%）时，多文件实现/重构/排障直上 `antigravity(slot: "fast")`（并发 ≤ 2）、架构规划直上 `slot: "deep"`，纯机械活走原生 `deepseek-v4.1-flash`；节流档（< 30%）收紧回原生主力 + 升级封顶 2 次；告急档（< 10%）暂停 Gemini 槽位全面退回原生。均沿用 `mode: "auto"`，`mode: "plan"` 由 `guard.mjs` 在 `pre-execute` 硬拦截。
