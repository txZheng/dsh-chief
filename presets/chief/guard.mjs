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

// The coordinator's only direct-write allowances. Resolved against the live
// cwd and compared as whole absolute paths, never as a prefix.
const WRITE_EXCEPTIONS = [
  '.dsh/chief/.gitignore',
  '.dsh/chief/notes.md',
  '.dsh/chief/next.md',
]
const DOT_DOT_SEGMENT = /(?:^|[\\/])\.\.(?:[\\/]|$)/
const WRITE_DENY_REASON = '总管只可直接写 .dsh/chief/.gitignore、.dsh/chief/notes.md、.dsh/chief/next.md；项目文件一律派 worker 修改。'

// Deliberately a whitelist. A tool that a future DSH or plugin adds is removed
// from the coordinator by default and stays available to workers.
const DEFAULT_KEEP = [
  // read-only verification
  'read', 'grep', 'glob',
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

  // `cua_run_code` is registered on a private child scope of dsh-cua, so
  // `tools.restrict()` cannot remove it from the coordinator's tool schema.
  // Deny the call before dispatch instead. The listener sits on the plugin
  // context and therefore sees every agent's calls: the agent check below is
  // what keeps workers and other presets untouched. `next()` preserves the
  // waterfall for everything else.
  const offPreExecute = ctx.on('tools/pre-execute', (exec, next) => {
    const agent = exec?.agent
    if (exec?.name === 'cua_run_code' && agent && !isChildAgent(agent) && belongsToChief(agent)) {
      return {
        kind: 'deny',
        reason: '总管禁用 cua_run_code：不能用它 sleep/定时器等待、轮询 worker 或跑 shell；派单后结束回合，worker 完成会开新回合。',
      }
    }
    if ((exec?.name === 'write' || exec?.name === 'edit') && agent && !isChildAgent(agent) && belongsToChief(agent)) {
      if (coordinatorWriteDenied(exec)) return { kind: 'deny', reason: WRITE_DENY_REASON }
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
      // Cordis also disposes ctx.on listeners with the context; disposing here
      // keeps an explicit handle so a preset reload cannot leave a stale deny.
      if (typeof offPreExecute === 'function') offPreExecute()
      for (const agent of [...tracked.values()]) lift(agent)
    })
  }
}
