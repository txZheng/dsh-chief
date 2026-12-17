# dsh-chief — Chief of Staff mode

> A super-agent session preset for DeepSeek Harness (MVP). You hand over an outcome; it carries the work to a verifiable finish: **contract → dispatch → verify → hand over**.

[中文](README.zh.md) · DSH `>= 0.3.0-rc.2`

## What the mode adds

| Mechanism | Where it lives | In one line |
|---|---|---|
| Narrow coordinator | `presets/chief/guard.mjs` | The main conversation's tool surface is reduced by a mechanism. Shell, code reading, web search and project edits are done by workers. |
| Contract | `chief-contract` skill | Multi-step, cross-session or deliverable work starts with `.dsh/chief/missions/<slug>.md`; acceptance criteria are frozen first. |
| Verification | `chief-verify` skill | A fresh subagent that did not execute the work checks every criterion with evidence. No PASS, no "done". |
| Handover | `chief-handover` skill | Before any pause the mission file gets where we stopped / next / blocked / open questions; `ledger.md` remembers rules, decisions and lessons across sessions. |

How it differs: `standard` does the work itself; `dsh-multitask` delegates heavy work; the chief also demands verified acceptance and a continuation line for the next session.

## Using it

1. Start a new session and pick **总管模式** (preset id `chief`) in the mode selector.
2. State the outcome, e.g. "get the next Shanxi report ready, show me first, don't send".
3. The coordinator first reads `.dsh/chief/ledger.md` and open missions. Work worth a contract gets one; a one-turn question is answered directly.
4. Before delivery it dispatches an independent verifier; you get result, verification evidence, remaining risk and decisions waiting on you.

The dossier is plain Markdown in your workspace — readable, editable, deletable:

```
<workspace>/.dsh/chief/
  ledger.md                 standing rules / settled decisions / lessons
  ledger-archive.md         overflow archive (optional)
  missions/<slug>.md        contract + progress + verification receipt + handover
```

## Tools kept for the coordinator (measured: 22 on the 0.3.0-rc.3 web Host)

Read-only checks: `read` `grep` `glob`. Delegation: `subagent` `subagent_fork` `send_message` `list_agents` `list_subagent_models` `workflow`. Collection: `job_list` `job_output` `job_kill`. Interaction and self-management: `ask_user_question` `todo_write` `create_goal` `get_goal` `update_goal` `present` `skill`. Dossier upkeep: `write` `edit`.
The keep set also names `interrupt_agent` and `exit_plan_mode`, but 0.3.0-rc.3 does not register them as tools.

`guard.mjs` removes the remaining tools on the agent's own scope (visible set − keep set); with both MCP families, cua and other plugins installed that is 37 names (`bash` `apply_patch` `web_search` `web_fetch` `plugin_manager` among them). On the same web Host: 22 for the coordinator, 30 for a worker (including `bash` and `wait_agent`). Workers are sibling scopes under the same preset and keep the full tool surface.

**Known leak**: `cua_run_code` is still visible to the coordinator. `dsh-cua` registers it on a child scope of the agent; `tools.restrict()` cannot remove that scope-local tool. The smoke run did not call it; fix in v1.

**Dispatching does not block**: `wait_agent` is not in the coordinator's roster (workers still have it). After starting a `subagent`, the chief does independent work if there is any, otherwise it ends the turn; worker completion starts a new turn. User messages that arrive in the meantime are handled normally, without waiting for the worker.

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
- **No dedicated verifier worker provider**: the verifier is a fresh `subagent` with a fixed brief.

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
