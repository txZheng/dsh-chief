# dsh-chief — Chief of Staff mode

> A super-agent session preset for DeepSeek Harness. **The coordinator inspects and verifies directly with read-only tools, workers execute, delivery stays fast and grounded.**

[中文](README.zh.md) · DSH `>= 0.3.0-rc.2`

## What it changes

| Mechanism | Where | One line |
|---|---|---|
| Narrow coordination + read-only `bash` | `presets/chief/guard.mjs` | The coordinator keeps read-only inspection plus allowlisted read-only/check `bash` (`git status/diff/log`, `npm run check`, `pytest`, `selftest.py`); project edits and write commands go to workers, and `cua_run_code` is denied at `pre-execute`. |
| Capped worker reuse | `presets/chief/guard.mjs` | Short same-task chains may reuse a worker via `send_message` to avoid cold-start overhead, hard-capped at **2 follow-ups per worker** (`maxSendPerWorker: 2`) to prevent context bloat. |
| On-demand Timeline | Native goal + Timeline | Ordinary 1–4 step tasks **skip Timeline by default**; only long-running or cross-session work creates a tree or `create_goal`. |
| Fast verification | Worker self-proof + coordinator `bash` | Lead self-check is the default (worker evidence + 1-second read-only `bash` check); fresh independent verification is reserved for gateless cross-module or high-risk changes, with a 2-round rework cap. |

## Using it

1. (Optional) Enable DSH's built-in Timeline under **Plugins → More → Timeline** for long-running objectives.
2. Start a new session and pick **总管模式** (preset id `chief`) in the mode selector.
3. State the outcome you want.

## Default work loop

1. Answer one-turn questions directly; run `git status`/`diff`/`log` or local checks directly with the coordinator's guarded read-only `bash` instead of spawning an inspection worker, while keeping pre-dispatch scoping to 1–2 steps rather than reading implementation/test files on the worker's behalf.
2. Skip creating a Timeline tree for routine 1–4 step tasks. Only long, cross-session, or ≥4-stage work uses `timeline_tree` / `timeline_tasks` (batched with dispatches; `todo_write` as fallback when Timeline is unavailable).
3. Dispatch `subagent` for edits and mutations: run independent subtasks in parallel in the same turn; combine pre-flight checks and execution in one worker for routine user-authorized operations (`commit`/`push`/`tag`, small finalized config edits); keep briefs pointer-based without pasting large code or log dumps.
4. Reuse the same worker via `send_message` for short follow-ups in the same repo/task chain, hard-capped by the guard at **2 follow-ups per worker**; start a fresh `subagent` once capped, switching modules/stages, or stuck in rework. `subagent_fork` is not used by default.
5. **Lead self-check by default**: for routine development, small items, deterministic script-gated work (`npm run check`, `pytest`, `selftest.py` exiting 0), and user-authorized mechanical wrap-ups (`commit`/`push`/new tag, small finalized config tweaks), the executing worker returns measured evidence and `git diff --stat`, and the coordinator verifies directly with read-only `bash`/`read`/`grep` — no fresh verifier required.
6. **Independent verification** (a fresh subagent, never reusing the previous verifier) is reserved for gateless cross-module changes, high-risk architecture/security judgment, uncertain scope, or unauthorized irreversible external actions; graded into blockers vs non-blocking nits, with a 2-round rework cap.

## No dossier by default

Do not create missions, contracts, ledgers, acceptance receipts, evidence directories or closure summaries, and do not create `.dsh/chief/` by default. Two exceptions only:

- The user explicitly says "remember": append that sentence to `.dsh/chief/notes.md`.
- Work truly has to continue in a new session: write `.dsh/chief/next.md` in at most 10 lines with result, next step and blockers.

Before the first write under `.dsh/chief/**`, create `.dsh/chief/.gitignore` containing `*`. For git tasks, require explicit-path `git add` only and forbid `git add .`, `git add -A` and `git add -f .dsh/chief`.

## Model routing (quota-aware 3-tier adaptive)

- **Live quota check**: The coordinator can run read-only `agy usage` via guarded `bash` (cached per session) and pick a tier based on remaining Gemini quota:
  - **Abundant (5h ≥ 30% and weekly ≥ 30%)**: Dispatch `antigravity(slot: "fast")` (`gemini-helium` + `medium`, concurrency ≤ 2) directly for multi-file implementation, refactoring, debugging and doc rewrites; go directly on round 1 to `antigravity(slot: "deep")` (`gemini-4-neon` + `high`) for architecture/planning/reviews; keep mechanical work (`commit`/`push`/`tag`, quick search) on native `subagent` (`deepseek-v4.1-flash`).
  - **Throttled (5h < 30% or weekly < 30%)**: Fall back to native `deepseek-v4.1-flash` as workhorse and cap Antigravity to architecture/stuck escalations (≤ 2 per goal, concurrency 1).
  - **Low (5h < 10% or weekly < 10%)**: Pause Gemini slots, route all work to native `dsh-opencode-go`, and report the next reset window.
- **Mode enforcement**: Keep `mode: "auto"`; passing `mode: "plan"` to `antigravity` is denied at `tools/pre-execute` by `guard.mjs`.

## Tools kept for the coordinator & pre-execute guards

The whitelist in `presets/chief/guard.mjs` (extended via `keep` in `cordis.patch.yml`) narrows each agent's own scope:

- Read-only checks & guarded local verify: `read` `grep` `glob` `bash` (read-only inspection and deterministic local check commands only)
- Delegation & model selection: `subagent` `subagent_fork` `send_message` (max 2 follow-ups per worker) `list_agents` `list_subagent_models` `interrupt_agent` `workflow`, plus `antigravity` `list_antigravity_models` in `cordis.patch.yml`
- Background recovery: `job_list` `job_output` `job_kill`
- Progress (on demand): `timeline_tree` `timeline_tasks` `timeline_pull` `timeline_read` `timeline_reply`, `create_goal` `get_goal` `update_goal`, and `todo_write` as fallback
- Interaction: `ask_user_question` `present` `skill` `exit_plan_mode`
- Direct writes: `write` `edit` (`.dsh/chief/.gitignore`, `notes.md`, `next.md` only)

`wait_agent` is deliberately absent. All runtime enforcement runs at `tools/pre-execute` dispatch time (`cua_run_code` denial, `write`/`edit` path allowlist, `bash` read-only/check allowlist, `send_message` per-worker reuse cap, and `antigravity` `mode: "plan"` denial). Workers and other presets are completely unaffected.

## Context caps and worker reports

The `cordis.patch.yml` settings apply to the coordinator and workers in the same preset:

| Tool | Setting | Per-call cap |
|---|---|---:|
| `read` | `readLimit` / `readMaxBytes` | 500 lines / 32,000 chars |
| `grep` | `grepMaxMatches` / `grepMaxLineBytes` | 60 matches / 1,000 chars each |
| `glob` | `globMaxResults` | 60 paths |
| `tool-result-pruner` | `thresholdChars` / `head` / `tail` | 16,384 / 8,192 / 2,048 chars |

Every worker brief ends with the report convention: only the result, key evidence (command/exit code/path:line or value), remaining risks and next step; no process narration and no reply length cap.

## Install and activate

- Install this directory as a bundle with DSH `plugin_manager`'s `install_bundle`.
- Restart DSH Desktop after upgrading `dsh-chief` (especially `guard.mjs` or persona changes), then open a new chief session.

## Verify

```sh
npm run check
# CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief
# CHIEF-GUARD-TEST-OK 20 scenarios
```

Checks cover preset anchors, guarded read-only `bash`, per-worker `send_message` cap (2), `antigravity` `mode: "plan"` denial, `write`/`edit` path allowlist, `cua_run_code` pre-execute denial and 20 mock scenarios. Measurements are in [docs/VERIFY.md](docs/VERIFY.md).

## License

MIT, see [LICENSE](LICENSE).
