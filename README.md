# dsh-chief — Chief of Staff mode

> A super-agent session preset for DeepSeek Harness (MVP). You hand over an outcome; it carries the work to a verifiable finish: **contract → dispatch → verify → hand over**.

[中文](README.zh.md) · DSH `>= 0.3.0-rc.2`

## What the mode adds

| Mechanism | Where it lives | In one line |
|---|---|---|
| Narrow coordinator | `presets/chief/guard.mjs` | The main conversation's tool surface is reduced by a mechanism. Shell, code reading, web search and project edits are done by workers. |
| Contract | `chief-contract` skill | Multi-step, cross-session or deliverable work starts with `.dsh/chief/missions/<slug>.md`; acceptance criteria are frozen first. |
| Verification | `chief-verify` skill | Risk-tiered: small items are self-verified by the coordinator; everything else gets a fresh subagent that did not execute the work. No verified pass, no "done". |
| Handover | `chief-handover` skill | Before any pause the mission file gets where we stopped / next / blocked / open questions; `ledger.md` remembers rules, decisions and lessons across sessions; closing clears scratch evidence and phase close folds the dossier. |

How it differs: `standard` does the work itself; `dsh-multitask` delegates heavy work; the chief also demands verified acceptance and a continuation line for the next session.

**Acceptance tiers** (written into the contract as `验收方式`; missing or uncertain means independent): only items with a single worker, 1–2 local files touched, reversible, no external send/publish/spend/delete/config/key involvement, and every criterion directly checkable with `read` / `grep` / `glob` use **self-verification** (the coordinator reads the artifact and evidence and writes the receipt). Multiple files, behavioral code changes, formal cross-session deliverables, or criteria needing tests use **independent verification** (fresh subagent). A failed self-check is reworked like any failure; if scope grows or is uncertain, switch to independent.

## Using it

1. Start a new session and pick **总管模式** (preset id `chief`) in the mode selector.
2. State the outcome, e.g. "get the next Shanxi report ready, show me first, don't send".
3. The coordinator first reads `.dsh/chief/ledger.md` and open missions. Work worth a contract gets one; a one-turn question is answered directly.
4. Before delivery it picks the verification tier: small items are checked by the coordinator itself with a receipt; everything else gets an independent verifier. You get result, verification evidence, remaining risk and decisions waiting on you.

The dossier is plain Markdown in your workspace — readable, editable, deletable:

```
<workspace>/.dsh/chief/
  .gitignore                one line `*`; makes git ignore chief/ including itself (created before the first dossier write)
  ledger.md                 standing rules / settled decisions / lessons
  missions/<slug>.md        contract + progress + verification receipt + handover
  closures/<date>-<phase>.md  one-page phase summary (replaces folded missions)
  evidence/<mission-id>/    scratch evidence; removed on mission or phase close
```

## Tools kept for the coordinator (measured: 22 on the 0.3.0-rc.3 web Host)

Read-only checks: `read` `grep` `glob`. Delegation: `subagent` `subagent_fork` `send_message` `list_agents` `list_subagent_models` `workflow`. Collection: `job_list` `job_output` `job_kill`. Interaction and self-management: `ask_user_question` `todo_write` `create_goal` `get_goal` `update_goal` `present` `skill`. Dossier upkeep: `write` `edit`.
The keep set also names `interrupt_agent` and `exit_plan_mode`, but 0.3.0-rc.3 does not register them as tools.

`guard.mjs` removes the remaining tools on the agent's own scope (visible set − keep set); with both MCP families, cua and other plugins installed that is 37 names (`bash` `apply_patch` `web_search` `web_fetch` `plugin_manager` among them). On the same web Host: 22 for the coordinator, 30 for a worker (including `bash` and `wait_agent`). Workers are sibling scopes under the same preset and keep the full tool surface.

**Known leak**: `cua_run_code` is still visible to the coordinator. `dsh-cua` registers it on a child scope of the agent; `tools.restrict()` cannot remove that scope-local tool. The smoke run did not call it; fix in v1.

**Dispatching does not block**: `wait_agent` is not in the coordinator's roster (workers still have it). After starting a `subagent`, the chief does independent work if there is any, otherwise it ends the turn; worker completion starts a new turn. User messages that arrive in the meantime are handled normally, without waiting for the worker.

## Context caps and the worker report convention

`cordis.patch.yml` caps three read-only tools per call (preset-level: the coordinator and workers under the same preset share the caps):

| Tool | Config | Per-call cap |
|---|---|---:|
| `read` | `readLimit` / `readMaxBytes` | 200 lines / 8,000 characters |
| `grep` | `grepMaxMatches` / `grepMaxLineBytes` | 60 matches / 1,000 characters per line |
| `glob` | `globMaxResults` | 60 paths |

Workers reading a longer file page with `offset` or use their `bash`. Every brief ends with the report convention: reply ≤1,500 characters (verifiers ≤2,000) with only result / key evidence (path:line) / remaining risk / next step; put reasoning, raw output and long arguments in the evidence file and cite its path. See the `chief-contract` and `chief-verify` skills.

## Keeping the dossier out of git

Before its first write under `.dsh/chief/**`, the chief writes `.dsh/chief/.gitignore` containing a single line `*`. Git reads it and ignores the whole `chief/` directory, including the `.gitignore` file itself: the dossier disappears from `git status`, and `git add .` / `git add -A` cannot stage it. No change to the repository's tracked `.gitignore` is needed, and sibling paths such as `.dsh/skills/` are unaffected.

Briefs for git-related work carry: stage only explicit deliverable paths with `git add`; never `git add .`, `git add -A`, or `git add -f .dsh/chief`; before committing, check `git status --short` and `git diff --cached --name-only` for `.dsh/`.

## Dossier cleanup

The dossier keeps only what can still affect the next step: the ledger and phase summaries. Once a mission has passed verification and is closed, the chief removes its `.dsh/chief/evidence/<mission-id>/` directory; the mission file stays until phase close. The verification receipt lives in the mission file itself, with reproducible anchors (repo path:line, deliverable path, commit, or check command and value); it must not point only at evidence that is about to be deleted. Worker briefs say the evidence directory is scratch and may not hold the only copy of source data or a deliverable.

When a phase or project ends, the chief writes a one-page `.dsh/chief/closures/<YYYY-MM-DD>-<phase>.md` (one line per closed mission: result, verification, deliverables, leftovers), prunes the ledger to entries that still apply, then deletes the folded mission files and their evidence. Open missions are untouched. Cleanup is limited to explicit paths under `.dsh/chief/**`; if in doubt, keep. The coordinator has no bash: a cleanup worker deletes the explicit path list. Cleaning a closed mission's evidence is standing authorization; other deletions still ask first.

## Install and reload

- Install with DSH `plugin_manager` action `install_bundle`, target this directory; or ask the chief conversation to do it.
- This adds the bundle layer to the `desktop` profile. The new preset appears in the mode selector for **new sessions**; existing sessions keep their composition.
- Requires the `agentPresets` registry (present in desktop/web profiles). A failed load stays on the roster with a diagnostic rather than disappearing silently.
- This MVP's `cordis.patch.yml` references the guard and skills directory by absolute path `/Users/sugar/dsh-test/dsh-chief/...`; update those two references if the repository moves.

## MVP limits (explicitly not done)

- **No automatic injection**: reading the ledger at session start is the coordinator's first `read`, driven by its persona, not a host hook. That is v1.
- **No `/dossier` or `/pending` commands, no panel**: v1.
- **No timers that execute defaults**: v2. `ask_user_question` plus a stated default carries this for now.
- **`write/edit` only under `.dsh/chief/**` is a persona rule**, not a path-enforced mechanism; the narrowed tool roster is a mechanism.
- **No dedicated verifier worker provider**: independent verification uses a fresh `subagent` with a fixed brief; small items are self-verified by the coordinator.

See `docs/DESIGN.md` for why v0 is cut this way.

## Verification

- `npm run check`: static checks (required files, key patch lines, skill frontmatter, guard `node --check`) plus 4 mocked guard scenarios.
- After install, `plugin_manager list_plugins` should show the `preset-chief` row active; then a live smoke test in a fresh session.
- Measured record: `docs/VERIFY.md`.

## License

MIT, see [LICENSE](LICENSE). `presets/chief/guard.mjs` is an independent
implementation in this repository. It contains no dsh-multitask code and does
not import it; it only uses DSH 0.3.0-rc.2's agent events, `tools.restrict`,
and the agent-preset registry.
