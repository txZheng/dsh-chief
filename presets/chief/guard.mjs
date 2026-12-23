// dsh-chief / presets / chief / guard.mjs
//
// Chief only: make the coordinator's tool surface small, without taking tools
// away from delegated workers. Installed only inside the `chief` preset.
//
// The restriction is put on each coordinator's own agent context. A child
// agent created by the subagent tools keeps its own scopes, so it never sees
// this restriction. If the session changes to another preset, the restriction
// is lifted; otherwise a former coordinator would keep a stale deny list.

import { isAbsolute, resolve } from 'node:path'

export const name = 'chief-guard'
export const inject = ['tools']

const DEFAULT_PRESET_ID = 'chief'
const DEFAULT_MAX_SEND_PER_WORKER = 2

// The coordinator's only direct-write allowances. Resolved against the live
// cwd and compared as whole absolute paths, never as a prefix.
const WRITE_EXCEPTIONS = [
  '.dsh/chief/.gitignore',
  '.dsh/chief/notes.md',
  '.dsh/chief/next.md',
]
const DOT_DOT_SEGMENT = /(?:^|[\\/])\.\.(?:[\\/]|$)/
const WRITE_DENY_REASON = '总管只可直接写 .dsh/chief/.gitignore、.dsh/chief/notes.md、.dsh/chief/next.md；项目文件一律派 worker 修改。'
const BASH_DENY_REASON = '总管 bash 仅限只读核对与确定性本地门禁（如 git status/diff/log、ls、agy usage、npm run check/test、pytest、selftest.py、node --check）；写操作、git 提交/推送、联网、安装或长耗时命令一律派 worker 执行。'
const ANTIGRAVITY_PLAN_DENY_REASON = '禁止向 antigravity 传 mode: "plan"（会导致运行失败）；请省略 mode 或使用 mode: "auto"，若需只读请在 prompt 中要求不修改文件。'

const READ_ONLY_CMDS = new Set([
  'ls', 'pwd', 'wc', 'head', 'tail', 'stat', 'file', 'which', 'echo', 'printf',
  'cat', 'rg', 'grep', 'sort', 'uniq', 'diff', 'true',
  'shasum', 'sha256sum', 'md5', 'md5sum', 'cksum',
  'du', 'df', 'realpath', 'readlink', 'dirname', 'basename', 'cut', 'tr', 'nl', 'comm', 'cmp',
])
const GIT_READ_ONLY_SUBS = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'rev-list',
  'merge-base', 'ls-files', 'describe', 'shortlog', 'show-ref', 'for-each-ref',
])

function tokenizeSegment(segment) {
  const tokens = []
  const re = /'[^']*'|"[^"]*"|\S+/g
  let m
  while ((m = re.exec(segment)) !== null) {
    let tok = m[0]
    if ((tok.startsWith("'") && tok.endsWith("'")) || (tok.startsWith('"') && tok.endsWith('"'))) {
      tok = tok.slice(1, -1)
    }
    tokens.push(tok)
  }
  return tokens
}

function isAllowedGitSegment(tokens) {
  // Skip global git flags such as `-C <dir>`, `--no-pager`, `-c k=v` (deny `-c` to stay strict).
  let i = 1
  while (i < tokens.length) {
    const t = tokens[i]
    if (t === '-C' && i + 1 < tokens.length) { i += 2; continue }
    if (t === '--no-pager') { i += 1; continue }
    break
  }
  const sub = tokens[i]
  if (!sub) return false
  if (GIT_READ_ONLY_SUBS.has(sub)) return true
  if (sub === 'branch') {
    const rest = tokens.slice(i + 1)
    return rest.every((arg) => arg.startsWith('-') && !/^-[dDmMcC]/.test(arg) && !/^--(delete|move|copy|force)/.test(arg))
  }
  if (sub === 'tag') {
    const rest = tokens.slice(i + 1)
    if (rest.length === 0) return true
    return rest.some((arg) => arg === '-l' || arg === '--list') && !rest.some((arg) => /^-[dafs]/.test(arg) || /^--(delete|annotate|force|sign)/.test(arg))
  }
  if (sub === 'remote') {
    const rest = tokens.slice(i + 1)
    return rest.length === 0 || rest.every((arg) => arg === '-v' || arg === '--verbose')
  }
  if (sub === 'config') {
    const rest = tokens.slice(i + 1)
    const hasReadFlag = rest.some((arg) => arg === '--list' || arg === '-l' || arg === '--get' || arg === '--get-all')
    const hasWriteFlag = rest.some((arg) => /^--(unset|unset-all|remove-section|rename-section|add|replace-all|edit)/.test(arg))
    return hasReadFlag && !hasWriteFlag
  }
  return false
}

function isAllowedBashSegment(segment) {
  const tokens = tokenizeSegment(segment.trim())
  if (tokens.length === 0) return false
  const cmd = tokens[0]

  if (READ_ONLY_CMDS.has(cmd)) return true
  if (cmd === 'git') return isAllowedGitSegment(tokens)
  if (cmd === 'pytest') return true

  if (cmd === 'sed') {
    // Allow read-only `sed -n ...` printing; forbid in-place editing (`-i`, `--in-place`).
    const rest = tokens.slice(1)
    if (!rest.includes('-n') && !rest.includes('--quiet') && !rest.includes('--silent')) return false
    return !rest.some((arg) => arg === '-i' || arg.startsWith('-i') || arg.startsWith('--in-place'))
  }

  if (cmd === 'find') {
    // Allow read-only `find`; forbid mutating or command-executing predicates.
    const rest = tokens.slice(1)
    return !rest.some((arg) => /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(arg))
  }

  if (cmd === 'npm') {
    let i = 1
    if (tokens[i] === '--prefix' && i + 1 < tokens.length) i += 2
    const sub = tokens[i]
    if (sub === 'test') return true
    if (sub === 'run' && (tokens[i + 1] === 'check' || tokens[i + 1] === 'test')) return true
    return false
  }

  if (cmd === 'node') {
    if (tokens[1] === '--check' || tokens[1] === '--test') return tokens.length >= 3
    if (tokens.length === 2 && /(?:^|[\\/])(?:check|guard\.test)\.mjs$/.test(tokens[1])) return true
    return false
  }

  if (cmd === 'agy') {
    if (tokens[1] !== 'usage') return false
    const rest = tokens.slice(2)
    for (let i = 0; i < rest.length; i += 1) {
      const a = rest[i]
      if (a === '--json' || a === '-h' || a === '--help') continue
      if (a === '--output-format' && i + 1 < rest.length && /^(text|json|stream-json)$/.test(rest[i + 1])) {
        i += 1
        continue
      }
      return false
    }
    return true
  }

  if (/(?:^|[\\/])python3?$/.test(cmd)) {
    // Allow selftest.py or `-m pytest` (with optional `-B`), including venv/conda python paths.
    let i = 1
    while (i < tokens.length && tokens[i] === '-B') i += 1
    if (i < tokens.length && /(?:^|[\\/])selftest\.py$/.test(tokens[i])) return true
    if (tokens[i] === '-m' && tokens[i + 1] === 'pytest') return true
    return false
  }

  return false
}

function splitBashSegments(cmd) {
  // Strip harmless stderr-only redirections (`2>/dev/null` and `2>&1`) outside quotes
  // before validating metacharacters and splitting on `&&`, `||`, `;`, `|`.
  const cleaned = cmd
    .replace(/(?:^|\s)2>\s*\/dev\/null(?=\s|$|[;&|])/g, ' ')
    .replace(/(?:^|\s)2>&1(?=\s|$|[;&|])/g, ' ')

  const segments = []
  let cur = ''
  let quote = null

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]
    const next = cleaned[i + 1]

    if (ch === '\n' || ch === '\r') return null

    if (quote === "'") {
      cur += ch
      if (ch === "'") quote = null
      continue
    }

    if (quote === '"') {
      if (ch === '\\' && next !== undefined) {
        cur += ch + next
        i += 1
        continue
      }
      if (ch === '`' || (ch === '$' && next === '(')) return null
      cur += ch
      if (ch === '"') quote = null
      continue
    }

    // Outside quotes
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    if (ch === '\\' && next !== undefined) {
      cur += ch + next
      i += 1
      continue
    }
    if (ch === '>' || ch === '<' || ch === '`' || ch === '(' || ch === ')' || (ch === '$' && next === '(')) {
      return null
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      segments.push(cur.trim())
      cur = ''
      i += 1
      continue
    }
    if (ch === '&') return null
    if (ch === ';' || ch === '|') {
      segments.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }

  if (quote !== null) return null
  segments.push(cur.trim())
  return segments
}

function coordinatorBashDenied(exec) {
  const cmd = exec?.arguments?.command
  if (typeof cmd !== 'string' || cmd.trim() === '') return '空命令'

  const segments = splitBashSegments(cmd)
  if (!segments || segments.length === 0 || segments.some((s) => s === '')) {
    return '含禁用 shell 语法（如文件重定向 >/<、子 shell、命令替换或换行）'
  }
  for (const seg of segments) {
    if (!isAllowedBashSegment(seg)) {
      const head = tokenizeSegment(seg)[0] || seg.slice(0, 32)
      return `拦截命令段：${head}`
    }
  }
  return null
}

// Deliberately a whitelist. A tool that a future DSH or plugin adds is removed
// from the coordinator by default and stays available to workers.
const DEFAULT_KEEP = [
  // read-only verification & guarded read-only/check bash
  'read', 'grep', 'glob', 'bash',
  // delegation and its follow-up
  // `wait_agent` is deliberately NOT kept: it blocks the coordinator's next
  // inbox input, so a chief that dispatches work could not handle the user's
  // next message. The host wakes the coordinator on worker completion instead.
  'subagent', 'subagent_fork', 'send_message', 'list_agents',
  'list_subagent_models', 'interrupt_agent', 'workflow',
  // background work recovery
  'job_list', 'job_output', 'job_kill',
  // work tracking: native goal + Timeline. todo_write is a fallback only when
  // Timeline is not installed; Timeline masks it while its own tools are active.
  'timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply',
  'todo_write',
  'create_goal', 'get_goal', 'update_goal',
  // user interaction
  'ask_user_question', 'present', 'skill', 'exit_plan_mode',
  // direct writes are reserved for the optional notes.md / next.md exceptions
  'write', 'edit',
]

function isChildAgent(agent) {
  const header = agent?.session?.header
  if (!header || typeof header !== 'object') return false
  if (header.origin === 'subagent') return true
  if (typeof header.parentSession === 'string' && header.parentSession !== '') return true
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
}

function sameNames(a, b) {
  if (!(a instanceof Set) || a.size !== b.length) return false
  for (const name of b) if (!a.has(name)) return false
  return true
}

export function apply(ctx, config) {
  if (config?.enabled === false) return

  const presetId = typeof config?.presetId === 'string' && config.presetId.trim() !== ''
    ? config.presetId.trim()
    : DEFAULT_PRESET_ID

  const maxSendPerWorker = typeof config?.maxSendPerWorker === 'number' && Number.isInteger(config.maxSendPerWorker) && config.maxSendPerWorker >= 0
    ? config.maxSendPerWorker
    : DEFAULT_MAX_SEND_PER_WORKER

  // Copy the defaults per plugin instance; config may append names.
  const keep = new Set(DEFAULT_KEEP)
  if (Array.isArray(config?.keep)) {
    for (const name of config.keep) if (typeof name === 'string' && name !== '') keep.add(name)
  }

  const warned = new Set()
  const warnOnce = (text) => {
    if (warned.has(text)) return
    warned.add(text)
    try { ctx.logger?.warn?.(`dsh-chief guard: ${text}`) } catch {}
  }

  /** agent -> { remove, deny } for coordinators that currently have a restriction. */
  const active = new WeakMap()
  /** agent -> Map<workerKey, number> for per-worker send_message reuse cap. */
  const sendCounts = new WeakMap()
  /** session id -> agent for the same coordinators (for radio events that only carry an id). */
  const tracked = new Map()

  const idOf = (agent) => {
    const id = agent?.session?.id ?? agent?.id
    return typeof id === 'string' && id !== '' ? id : undefined
  }

  const lift = (agent) => {
    if (!agent) return
    const id = idOf(agent)
    if (id !== undefined) tracked.delete(id)
    sendCounts.delete(agent)
    const entry = active.get(agent)
    if (!entry) return
    active.delete(agent)
    try { entry.remove() } catch (error) {
      warnOnce(`lifting a stale restriction failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * The live composition is authoritative. The session-recorded preset is a
   * fallback for the short window before the live binding is readable.
   */
  const belongsToChief = (agent) => {
    const registry = (() => {
      try { return ctx.get('agentPresets') } catch { return undefined }
    })()
    if (!registry) return false
    try {
      const live = registry.composedPreset?.(agent.ctx)
      if (typeof live === 'string') return live === presetId
    } catch {}
    try { return registry.presetForSession?.(agent.session) === presetId } catch {}
    return false
  }

  const visibleNames = (agent) => {
    const sources = [agent?.ctx?.tools]
    try { sources.push(ctx.get('tools')) } catch {}
    for (const tools of sources) {
      if (typeof tools?.getAll !== 'function') continue
      try {
        const list = tools.getAll(agent)
        if (!Array.isArray(list)) continue
        const names = []
        for (const definition of list) {
          const name = definition?.name
          if (typeof name === 'string' && name !== '' && name !== 'run_code') names.push(name)
        }
        if (names.length > 0) return names
      } catch {}
    }
    return []
  }

  const isAbsolutePath = (value) => typeof value === 'string' && value !== '' && isAbsolute(value)

  /**
   * Conservative pre-dispatch check for a coordinator's direct write. A bad
   * path or a missing/non-absolute cwd is denied rather than guessed at.
   */
  const coordinatorWriteDenied = (exec) => {
    const file = exec?.arguments?.file_path
    if (typeof file !== 'string' || file === '') return true
    if (file.includes('\0') || file.startsWith('~') || DOT_DOT_SEGMENT.test(file)) return true

    let cwd
    if (exec.host !== undefined) {
      cwd = exec?.host?.cwd
    } else {
      const session = exec?.agent?.session
      try { cwd = ctx.get('workingDirectory')?.get?.(session) } catch {}
      if (!isAbsolutePath(cwd)) cwd = session?.header?.cwd
    }
    if (!isAbsolutePath(cwd)) return true

    const target = resolve(cwd, file)
    return !WRITE_EXCEPTIONS.some((exception) => resolve(cwd, exception) === target)
  }

  const coordinatorSendDenied = (agent, exec) => {
    const raw = exec?.arguments?.agent ?? exec?.arguments?.name ?? exec?.arguments?.agentId
    if (typeof raw !== 'string' || raw.trim() === '') return null
    const key = raw.trim()
    let map = sendCounts.get(agent)
    if (!map) {
      map = new Map()
      sendCounts.set(agent, map)
    }
    const used = map.get(key) ?? 0
    if (used >= maxSendPerWorker) {
      return `该 worker（${key}）已续接达上限（${maxSendPerWorker} 次），上下文可能已膨胀；请新开 fresh subagent 并附关键文件路径与已确认结论。`
    }
    map.set(key, used + 1)
    return null
  }

  const install = (agent, deny) => {
    const scoped = agent?.ctx?.tools
    if (typeof scoped?.restrict !== 'function') {
      warnOnce('agent.ctx.tools.restrict() is not available; this coordinator keeps the full roster')
      return
    }
    try {
      const remove = scoped.restrict({ deny })
      if (typeof remove !== 'function') {
        warnOnce('tools.restrict() did not return a disposer; this coordinator keeps the full roster')
        return
      }
      active.set(agent, { remove, deny: new Set(deny) })
      const id = idOf(agent)
      if (id !== undefined) tracked.set(id, agent)
      try { ctx.logger?.info?.(`dsh-chief guard: narrow roster applied, withheld ${deny.length} tool(s)`) } catch {}
    } catch (error) {
      warnOnce(`applying the coordinator restriction failed: ${error instanceof Error ? error.message : String(error)}; this coordinator keeps the full roster`)
    }
  }

  const sync = (agent) => {
    if (!agent) return

    if (isChildAgent(agent) || !belongsToChief(agent)) {
      lift(agent)
      return
    }

    const previous = active.get(agent)
    const current = visibleNames(agent)
    if (current.length === 0) {
      if (previous) lift(agent)
      else warnOnce('no tool definitions were readable for a coordinator; restriction not applied yet')
      return
    }

    // After a restriction the current list lacks the denied names. Put the
    // previous deny set back to recover the full set and notice new tools.
    const universe = new Set(current)
    if (previous) for (const name of previous.deny) universe.add(name)

    const deny = []
    for (const name of universe) if (name !== 'run_code' && !keep.has(name)) deny.push(name)

    if (deny.length === 0) {
      lift(agent)
      return
    }
    if (previous && sameNames(previous.deny, deny)) return

    // The old restriction must be gone before a new one is installed.
    lift(agent)
    install(agent, deny)
  }

  // Batch synchronous re-entrancy. Strictly limiting tools may emit
  // `tools/change` again, which would call sync in a loop without this gate.
  const pending = new Set()
  let flushing = false
  const flush = () => {
    if (flushing) return
    flushing = true
    try {
      let rounds = 0
      while (pending.size > 0 && rounds < 4) {
        rounds += 1
        const batch = [...pending]
        pending.clear()
        for (const agent of batch) {
          try { sync(agent) } catch (error) {
            warnOnce(`recomputing the coordinator restriction failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      }
      if (pending.size > 0) {
        pending.clear()
        warnOnce('tool-surface recomputation did not settle after 4 rounds')
      }
    } finally {
      flushing = false
    }
  }
  const schedule = (agent) => {
    if (!agent) return
    pending.add(agent)
    flush()
  }

  ctx.on('agent/created', (payload) => schedule(payload?.agent))
  ctx.on('agent/disposed', (payload) => {
    const agent = payload?.agent
    if (!agent) return
    pending.delete(agent)
    lift(agent)
  })
  ctx.on('agent-preset/selected', (sessionId) => {
    let agent = tracked.get(sessionId)
    if (!agent) {
      try { agent = ctx.get('agents')?.get?.(sessionId) } catch {}
    }
    if (agent) schedule(agent)
  })
  ctx.on('tools/change', () => {
    for (const agent of tracked.values()) pending.add(agent)
    flush()
  })
  ctx.on('tools/post-execute', (exec, _result, next) => {
    try { schedule(exec?.agent) } catch {}
    return next()
  }, { prepend: true })

  // Pre-execute coordinator guards:
  // 1. `cua_run_code`: denied for coordinator (private child scope cannot be removed via restrict).
  // 2. `write` / `edit`: restricted to `.dsh/chief/{.gitignore,notes.md,next.md}`.
  // 3. `bash`: restricted to read-only inspection & deterministic local checks.
  // 4. `send_message`: capped per worker (`maxSendPerWorker`) to prevent context bloat.
  const offPreExecute = ctx.on('tools/pre-execute', (exec, next) => {
    const agent = exec?.agent
    if (!agent || isChildAgent(agent) || !belongsToChief(agent)) return next()

    if (exec?.name === 'cua_run_code') {
      return {
        kind: 'deny',
        reason: '总管禁用 cua_run_code：不能用它 sleep/定时器等待、轮询 worker 或跑 shell；派单后结束回合，worker 完成会开新回合。',
      }
    }
    if (exec?.name === 'write' || exec?.name === 'edit') {
      if (coordinatorWriteDenied(exec)) return { kind: 'deny', reason: WRITE_DENY_REASON }
    }
    if (exec?.name === 'bash') {
      const detail = coordinatorBashDenied(exec)
      if (detail) return { kind: 'deny', reason: `${BASH_DENY_REASON}（${detail}）` }
    }
    if (exec?.name === 'send_message') {
      const reason = coordinatorSendDenied(agent, exec)
      if (reason) return { kind: 'deny', reason }
    }
    if (exec?.name === 'antigravity') {
      const mode = exec?.arguments?.mode
      if (typeof mode === 'string' && mode.trim().toLowerCase() === 'plan') {
        return { kind: 'deny', reason: ANTIGRAVITY_PLAN_DENY_REASON }
      }
    }
    return next()
  }, { prepend: true })

  // Covers a guard that is mounted after some agents already exist (preset
  // reload, for example). On a normal first mount this list is empty.
  try {
    const agents = ctx.get('agents')
    if (typeof agents?.list === 'function') {
      for (const agent of agents.list()) schedule(agent)
    }
  } catch {}

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      if (typeof offPreExecute === 'function') offPreExecute()
      for (const agent of [...tracked.values()]) lift(agent)
    })
  }
}
