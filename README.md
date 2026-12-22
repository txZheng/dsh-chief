# dsh-chief — Chief of Staff mode

> A super-agent session preset for DeepSeek Harness. **Goals and Timeline track the work, workers do it, verification gates delivery.**

[中文](README.zh.md) · DSH `>= 0.3.0-rc.2`

## What it changes

| Mechanism | Where | One line |
|---|---|---|
| Narrow coordination | `presets/chief/guard.mjs` | The main conversation reads, dispatches and checks progress; shell, code reading and project edits go to workers, and the coordinator's `cua_run_code` is denied at dispatch. |
| Goals and task list | Native goal + Timeline | `create_goal` holds long-running outcomes; `timeline_tree` / `timeline_tasks` split deliverables and record status. |
| Verification | Persona + fresh subagent | The lead self-checks small items and conventional work with a passing script gate; everything else gets independent verification. No pass, no "done". |
| Context economy | Tool caps + fresh workers by default + reports | Start a fresh worker by default; read only needed line ranges; worker reports carry results, evidence, risks and next steps. |

The coordinator does not ask you to maintain task documents: the current goal and Timeline tree are the working state. A pause records the next step in the task note, not in a handover file.

## Using it

1. Enable DSH's built-in Timeline under **Plugins → More → Timeline**; it replaces Todo by default in this profile.
2. Start a new session and pick **总管模式** (preset id `chief`) in the mode selector.
3. State the outcome you want.

## Default work loop

1. Answer a one-turn question directly; do not create a goal or tree for it.
2. Skip creating a Timeline tree for 1–2 step or single-worker tasks; dispatch directly. For multi-step work, reuse a suitable Timeline tree if one exists. Otherwise create one with `timeline_tree`: top-level tasks are deliverables, subtasks are steps. Use `timeline_tasks` when work starts, finishes, blocks or changes scope, batching updates in the same turn as the next dispatch instead of spending a standalone turn on status bookkeeping.
3. For a long-running objective (many turns, external waits, automatic continuation), use `create_goal` to state the final result and completion line. Ordinary multi-step work uses Timeline only. Do not duplicate the steps across both. Fall back to `todo_write` only when Timeline tools are unavailable.
4. Before starting, put "what to deliver, what counts as done" in the top-level task description or the worker brief. Dispatch independent subtasks in parallel within the same turn; keep briefs pointer-based (goal, task weight/type, relevant file paths and line numbers, boundaries and acceptance criteria — do not paste large code or log dumps).
5. Verify before saying done. **Lead self-check** covers two cases, both reversible and with no external send/publish/spend/delete/config/keys: (1) the original small item — one worker, 1–2 local files, every criterion directly checkable by `read` / `grep` / `glob`; (2) conventional development with a deterministic script gate — e.g. `npm run check`, `pytest`, `selftest.py` — where the automated test or gate exits 0 and the change scope is clear. For (2) the executing worker reports the command, exit code and `git diff --stat`; the lead reads or greps the key diff and test command and self-checks, with no fresh verifier required. **Independent verification** (a fresh subagent that did not execute the work, scoping to change-boundary checks, key command reruns and acceptance criteria — returning PASS/FAIL graded into blockers vs non-blocking nits) is reserved for design/architecture judgment, cross-module behavior regression, no automated gate, expanded or uncertain scope, and tasks touching external send/publish/spend/delete/config/keys. Once core functionality/numbers pass, non-blocking nits do not spawn another independent verifier; send failed work back under the reuse boundary below, stop and ask the user if 2 rework rounds still do not converge, and upgrade verification if scope grows or code behavior changes.
6. Record the verdict and evidence in the Timeline task note, then reply with: result, verification verdict and evidence location, remaining risks, decisions awaiting the user.

## Fresh workers by default

Dispatch a fresh `subagent` by default. Use `send_message` to continue an existing worker only in three cases: adding a requirement to a running worker, sending a defect in the same task back to the original worker, or resuming the same unfinished thread. After a worker has delivered and work moves to the next stage, changes role or changes scope, start a fresh `subagent` and include artifact paths, accepted findings, remaining issues and acceptance criteria in the brief. Independent verification does not reuse the previous verifier. `subagent_fork` is not used by default; reserve it for short continuations that genuinely need the main conversation's context.

## No dossier by default

Do not create missions, contracts, ledgers, acceptance receipts, evidence directories or closure summaries, and do not create `.dsh/chief/` by default. Two exceptions only:

- The user explicitly says "remember": append that sentence to `.dsh/chief/notes.md`.
- Work truly has to continue in a new session: write `.dsh/chief/next.md` in at most 10 lines with result, next step and blockers. Read it when the user says "continue" in that new session.

Before the first write under `.dsh/chief/**`, create `.dsh/chief/.gitignore` containing `*`. For git tasks, the worker brief requires explicit-path `git add` only and forbids `git add .`, `git add -A` and `git add -f .dsh/chief`; confirm no `.dsh/` entry is staged before committing.

## Model routing (opencode-go by default, Antigravity on escalation)

- **Default workhorse**: Dispatch native `subagent` (`provider: "dsh-opencode-go"`) for routine implementation, fixes, tests, refactoring, research and verification — `deepseek-v4.1-flash` by default for multi-step work, `hy4-flash` for low-risk lightweight or batch tasks.
- **First-level escalation — `fast` (coordinator only)**: Escalate to `antigravity(slot: "fast")` (`gemini-helium` + `medium`) only when a concrete technical problem has survived 1–2 genuine native attempts, or when it involves tricky concurrency, performance, security, unfamiliar protocols or complex API behavior. Keep the default `mode: "auto"` and do not pass `mode: "plan"`; the child may directly locate, edit and run the necessary verification in the current workspace.
- **Second-level escalation — `deep` (coordinator only)**: When the user explicitly asks for a proposal, plan, design or architecture/design review, or when there is clear architectural uncertainty, a hard-to-locate cross-module root cause, a need for a design, a major trade-off or a high-risk review, dispatch `antigravity(slot: "deep")` (`gemini-4-neon` + `high`) directly from the start — do not go through `fast` first. Keep the default `mode: "auto"` and do not pass `mode: "plan"`; the child may edit files and run verification as the task requires, with no read-only default. Only when the user explicitly asks for a plan/review only and no file changes should the prompt tell it not to edit.
- **Budget, briefs and acceptance**: Default cap of 2 Antigravity delegations per user goal (`fast` and `deep` combined) and concurrency 1. Do not escalate just because a task is large, has many files or long context — split it into native tasks instead; Antigravity does not take routine bulk work. Briefs must be self-contained: working directory, relevant files, prior attempts and evidence, goal and acceptance criteria. An Antigravity child may edit and verify directly in the workspace; the result is accepted through normal task verification, and rework is re-delegated by the coordinator.

## Tools kept for the coordinator

The whitelist in `presets/chief/guard.mjs` (extended via `keep` in `cordis.patch.yml`) narrows each agent's own scope:

- Read-only checks: `read` `grep` `glob`
- Delegation and model selection: `subagent` `subagent_fork` `send_message` `list_agents` `list_subagent_models` `interrupt_agent` `workflow`, plus `antigravity` `list_antigravity_models` in `cordis.patch.yml`
- Background recovery: `job_list` `job_output` `job_kill`
- Progress: `timeline_tree` `timeline_tasks` `timeline_pull` `timeline_read` `timeline_reply`, `create_goal` `get_goal` `update_goal`, and `todo_write` as fallback
- Interaction: `ask_user_question` `present` `skill` `exit_plan_mode`
- Direct writes: `write` `edit`, for the two optional-file exceptions above only

`wait_agent` is deliberately absent: it blocks the coordinator's next inbox input. After dispatching, do anything independent that remains, then end the turn; a worker completion starts a new turn, and user messages are handled meanwhile. `cua_run_code` is denied for the same reason: no timer waits, polling or shell fallback.

Workers are sibling scopes under the same preset and keep the full tool surface, including `cua_run_code`. The coordinator's `write` / `edit` path limit is enforced at `tools/pre-execute` dispatch time: only `.dsh/chief/.gitignore`, `.dsh/chief/notes.md` and `.dsh/chief/next.md` are allowed (resolved against the live cwd and matched as whole absolute paths); every other path is denied with a prompt to hand project files to a worker. Tool-surface narrowing is enforced by the guard. Known leak: `cua_run_code` is registered on dsh-cua's private child scope, so `tools.restrict()` cannot remove it from the tool schema or request header. The guard denies the coordinator's call at `tools/pre-execute` dispatch time with a model-readable reason — it is **not** removed from the request header. Workers and other presets are unaffected.

## Context caps and worker reports

The `cordis.patch.yml` settings apply to the coordinator and workers in the same preset:

| Tool | Setting | Per-call cap |
|---|---|---:|
| `read` | `readLimit` / `readMaxBytes` | 500 lines / 32,000 chars |
| `grep` | `grepMaxMatches` / `grepMaxLineBytes` | 60 matches / 1,000 chars each |
| `glob` | `globMaxResults` | 60 paths |
| `tool-result-pruner` | `thresholdChars` / `head` / `tail` | 16,384 / 8,192 / 2,048 chars |

Every worker brief ends with the report convention: only the result, key evidence (path:line or command and value), remaining risks and next step; no process narration. There is no reply length cap: include what the evidence requires, and do not rewrite repeatedly or drop evidence to fit a length. Use `offset` for more reads; the worker handles its own long output.

## Install and activate

- Install this directory as a bundle with DSH `plugin_manager`'s `install_bundle`, or ask the chief conversation to install it.
- Installation adds it to the `desktop` profile's bundle layer. The preset appears in the mode selector for **new sessions**; existing sessions keep their current composition.
- Activation depends on the `agentPresets` registry, which desktop/web profiles include. A failed load leaves the preset listed with diagnostics.
- This local MVP wires its guard by absolute path in `cordis.patch.yml`: `/Users/sugar/dsh-test/dsh-chief/presets/chief/guard.mjs`. Change that one path if the repository moves.
- Timeline ships with DSH as an optional plugin; without it the chief falls back to `todo_write`. Preset changes apply to new sessions; existing sessions keep their composition.
- Measured on DSH 0.3.0-rc.4: an already-running Desktop host may keep the old persona and raw `guard.mjs` cached even for a new session; `plugin_manager set_bundle` reports `restart-required: unmanaged-plugin`. Restart DSH after upgrading `dsh-chief`, then open a new chief session. A fresh isolated process was verified to load the new guard.

## Verify

```sh
npm run check
# CHIEF-CHECK-OK root=/Users/sugar/dsh-test/dsh-chief
# CHIEF-GUARD-TEST-OK 15 scenarios
```

The checks cover preset anchors, Timeline tool retention, the Todo fallback, context caps, absence of removed skills, guard syntax, the `cua_run_code` pre-execute denial and 15 mock scenarios. Measurements are in [docs/VERIFY.md](docs/VERIFY.md).

## Limits

- Working state lives in the current session's goal/Timeline; a new session does not automatically see an old tree. Use a fork, or write the single `next.md` note.
- No timed auto-advance, UI panel or custom commands.
- No persistent memory by default; write `notes.md` only when the user explicitly says "remember".

## License

MIT, see [LICENSE](LICENSE).
