#!/usr/bin/env node
// Mock-Context tests for presets/chief/guard.mjs. No DSH runtime needed.
import assert from 'node:assert/strict'
import { apply } from '../presets/chief/guard.mjs'

function setup() {
  const listeners = new Map()
  const agents = []
  let reentrant = 0
  const workingDirectory = new Map()

  const ctx = {
    logger: { info() {}, warn() {} },
    on(event, fn, options = {}) {
      if (!listeners.has(event)) listeners.set(event, [])
      const chain = listeners.get(event)
      if (options?.prepend) chain.unshift(fn)
      else chain.push(fn)
      return () => {
        const i = chain.indexOf(fn)
        if (i >= 0) chain.splice(i, 1)
      }
    },
    effect(fn) { fn() },
    get(name) {
      if (name === 'agentPresets') return registry
      if (name === 'agents') return { list: () => [...agents], get: (id) => agents.find(a => a.id === id) }
      if (name === 'tools') return { getAll: (agent) => agent.ctx.tools.getAll(agent) }
      if (name === 'workingDirectory') {
        return { get: (session) => workingDirectory.get(session) ?? session?.header?.cwd }
      }
      return undefined
    },
  }

  const registry = {
    composedPreset: (agentCtx) => agentCtx.owner,
    presetForSession: (session) => session.recorded,
  }

  const emit = (event, ...args) => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn(...args)
  }

  // Cordis waterfall events: the last argument is `next()`, and an untouched
  // `next()` resolves to { kind: 'allow' }. Mirror that so a test observes the
  // exact decision object the dispatcher would receive.
  const callPreExecute = (exec) => {
    const chain = [...(listeners.get('tools/pre-execute') ?? [])]
    const run = (index) => {
      if (index >= chain.length) return Promise.resolve({ kind: 'allow' })
      return chain[index](exec, () => run(index + 1))
    }
    return run(0)
  }

  function makeAgent({ id, owner, recorded = owner, child = false, cwd = '/workspace', initial = ['read', 'write', 'bash', 'web_search', 'plugin_manager'] }) {
    let restricted = new Set()
    const agent = {
      id,
      session: { id, recorded, header: { agentPreset: recorded, cwd, ...(child ? { origin: 'subagent', delegationDepth: 1 } : {}) } },
      ctx: { owner },
    }
    agent.ctx.tools = {
      getAll: () => initial.filter(name => !restricted.has(name)).map(name => ({ name })),
      restrict(filter) {
        reentrant += 1
        assert.ok(filter.deny && filter.deny.length > 0, 'guard should pass a non-empty deny list')
        restricted = new Set(filter.deny)
        emit('tools/change')
        let alive = true
        return () => { if (alive) { alive = false; restricted = new Set() } }
      },
    }
    agent.__denied = () => [...restricted]
    agent.__base = initial
    agents.push(agent)
    return agent
  }

  return {
    ctx, emit, callPreExecute, makeAgent, agents,
    setWorkingDirectory: (session, cwd) => workingDirectory.set(session, cwd),
    get reentrant() { return reentrant },
  }
}

function testBasicNarrowing() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  const worker = s.makeAgent({ id: 'worker-1', owner: 'chief', child: true })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: main })
  s.emit('agent/created', { agent: worker })
  s.emit('agent/created', { agent: standard })

  assert.deepEqual(main.__denied().sort(), ['bash', 'plugin_manager', 'web_search'])
  assert.deepEqual(worker.__denied(), [])
  assert.deepEqual(standard.__denied(), [])
  assert.ok(!main.__denied().includes('read'))
  assert.ok(!main.__denied().includes('write'))
  assert.equal(s.reentrant, 1, 'a self-triggered tools/change must not cause a second restrict call')
}

function testNewToolAndPresetSwitch() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.__denied().sort(), ['bash', 'plugin_manager', 'web_search'])

  // A newly registered tool must be withheld on the next sync.
  main.__base.push('dynamic_tool')
  s.emit('tools/change')
  assert.ok(main.__denied().includes('dynamic_tool'))

  main.ctx.owner = 'standard'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(main.__denied(), [], 'switching away must lift the restriction')

  main.ctx.owner = 'chief'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(main.__denied().sort(), ['bash', 'dynamic_tool', 'plugin_manager', 'web_search'])
}

function testInitialFallbackAndDispose() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  // Live composed preset is momentarily unreadable; the recorded session preset still says chief.
  const main = s.makeAgent({ id: 'main', owner: undefined, recorded: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.__denied().sort(), ['bash', 'plugin_manager', 'web_search'])

  s.emit('agent/disposed', { agent: main })
  assert.deepEqual(main.__denied(), [])
}

function testDisabled() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief', enabled: false })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.__denied(), [])
}

function testWaitAgentWithheld() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const roster = ['read', 'write', 'wait_agent']
  const main = s.makeAgent({ id: 'main', owner: 'chief', initial: [...roster] })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.ctx.tools.getAll().map(t => t.name), ['read', 'write'])

  // Workers keep the full roster, including wait_agent.
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true, initial: [...roster] })
  s.emit('agent/created', { agent: worker })
  assert.deepEqual(worker.__denied(), [])
  assert.deepEqual(worker.ctx.tools.getAll().map(t => t.name), ['read', 'write', 'wait_agent'])
}

function testTimelineToolsKept() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const roster = [
    'read', 'write', 'edit',
    'timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply',
    'todo_write', 'create_goal', 'get_goal', 'update_goal',
    'bash', 'plugin_manager',
  ]
  const main = s.makeAgent({ id: 'main', owner: 'chief', initial: roster })
  s.emit('agent/created', { agent: main })

  assert.deepEqual(main.__denied().sort(), ['bash', 'plugin_manager'])
  assert.deepEqual(
    main.ctx.tools.getAll().map(t => t.name),
    roster.filter(name => name !== 'bash' && name !== 'plugin_manager'),
  )
  assert.ok(main.__denied().every(name => !name.startsWith('timeline_')))

  // Workers still own their full roster and the Timeline tools they use.
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true, initial: roster })
  s.emit('agent/created', { agent: worker })
  assert.deepEqual(worker.__denied(), [])
}

async function testCuaRunCodeDeniedForChiefCoordinator() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })

  const decision = await s.callPreExecute({ name: 'cua_run_code', agent: main })
  assert.equal(decision.kind, 'deny', 'chief coordinator must be denied at dispatch time')
  assert.match(decision.reason, /cua_run_code/)
  assert.match(decision.reason, /总管禁用/)
  assert.match(decision.reason, /定时器|sleep/)
  assert.match(decision.reason, /shell/)
  assert.match(decision.reason, /派单后结束回合/)

  // Delegation must still work for every other tool.
  assert.deepEqual(await s.callPreExecute({ name: 'read', agent: main }), { kind: 'allow' })
}

async function testCuaRunCodeAllowedForWorker() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  s.emit('agent/created', { agent: worker })
  assert.deepEqual(
    await s.callPreExecute({ name: 'cua_run_code', agent: worker }),
    { kind: 'allow' },
    'a chief worker keeps cua_run_code',
  )
}

async function testCuaRunCodeAllowedOutsideChief() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: standard })
  assert.deepEqual(
    await s.callPreExecute({ name: 'cua_run_code', agent: standard }),
    { kind: 'allow' },
    'another preset must not be guarded',
  )
}

async function testCuaRunCodeAllowedWhenDisabledOrSwitched() {
  const off = setup()
  apply(off.ctx, { presetId: 'chief', enabled: false })
  const disabled = off.makeAgent({ id: 'off', owner: 'chief' })
  off.emit('agent/created', { agent: disabled })
  assert.deepEqual(
    await off.callPreExecute({ name: 'cua_run_code', agent: disabled }),
    { kind: 'allow' },
    'enabled:false installs no guard',
  )

  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.equal((await s.callPreExecute({ name: 'cua_run_code', agent: main })).kind, 'deny')

  main.ctx.owner = 'standard'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(
    await s.callPreExecute({ name: 'cua_run_code', agent: main }),
    { kind: 'allow' },
    'switching the session away from chief lifts the guard',
  )
}

const WRITE_EDIT_DENY_REASON = /项目文件一律派 worker 修改/
const writeExec = (name, agent, argumentsValue) => ({ name, agent, arguments: argumentsValue })

async function testChiefWriteEditAllowedExceptionPaths() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })

  const allowed = [
    '.dsh/chief/.gitignore', '.dsh/chief/notes.md', '.dsh/chief/next.md',
    './.dsh/chief/.gitignore', './.dsh/chief/notes.md', './.dsh/chief/next.md',
    '/workspace/.dsh/chief/.gitignore', '/workspace/.dsh/chief/notes.md', '/workspace/.dsh/chief/next.md',
  ]
  for (const file_path of allowed) {
    for (const name of ['write', 'edit']) {
      assert.deepEqual(
        await s.callPreExecute(writeExec(name, main, { file_path })),
        { kind: 'allow' },
        `${name} ${file_path} must be allowed for the chief coordinator`,
      )
    }
  }
}

async function testChiefWriteEditDeniedProjectFiles() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })

  const denied = [
    'src/app.js', 'README.md', 'notes.md', '.dsh/chief/other.md',
    '.dsh/chief/../../README.md', '../outside.md', '~/.dsh/chief/notes.md',
    '/workspace/src/app.js', '/etc/passwd',
  ]
  for (const file_path of denied) {
    for (const name of ['write', 'edit']) {
      const decision = await s.callPreExecute(writeExec(name, main, { file_path }))
      assert.equal(decision.kind, 'deny', `${name} ${file_path} must be denied for the chief coordinator`)
      assert.match(decision.reason, WRITE_EDIT_DENY_REASON)
    }
  }
  for (const name of ['write', 'edit']) {
    const decision = await s.callPreExecute(writeExec(name, main, {}))
    assert.equal(decision.kind, 'deny', `${name} without file_path must be denied`)
    assert.match(decision.reason, WRITE_EDIT_DENY_REASON)
  }
}

async function testWriteEditAllowedForChiefWorker() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  s.emit('agent/created', { agent: worker })

  for (const file_path of ['src/app.js', 'README.md']) {
    for (const name of ['write', 'edit']) {
      assert.deepEqual(
        await s.callPreExecute(writeExec(name, worker, { file_path })),
        { kind: 'allow' },
        `a chief worker keeps ${name} on ${file_path}`,
      )
    }
  }
}

async function testWriteEditAllowedOutsideChief() {
  for (const owner of ['standard', 'cordis']) {
    const s = setup()
    apply(s.ctx, { presetId: 'chief' })
    const agent = s.makeAgent({ id: owner, owner })
    s.emit('agent/created', { agent })

    for (const file_path of ['src/app.js', 'README.md', '~/.dsh/chief/notes.md', '../outside.md']) {
      for (const name of ['write', 'edit']) {
        assert.deepEqual(
          await s.callPreExecute(writeExec(name, agent, { file_path })),
          { kind: 'allow' },
          `a ${owner} agent keeps ${name} on ${file_path}`,
        )
      }
    }
  }
}

async function testWriteEditUsesLiveWorkingDirectory() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief', cwd: '/workspace' })
  s.emit('agent/created', { agent: main })

  s.setWorkingDirectory(main.session, '/repo')
  assert.deepEqual(
    await s.callPreExecute(writeExec('write', main, { file_path: '.dsh/chief/notes.md' })),
    { kind: 'allow' },
    'a relative path resolves against the live working directory',
  )
  const stale = await s.callPreExecute(writeExec('write', main, { file_path: '/workspace/.dsh/chief/notes.md' }))
  assert.equal(stale.kind, 'deny', 'the absolute target under the stale header cwd is denied')
  assert.match(stale.reason, WRITE_EDIT_DENY_REASON)
}

testBasicNarrowing()
testNewToolAndPresetSwitch()
testInitialFallbackAndDispose()
testDisabled()
testWaitAgentWithheld()
testTimelineToolsKept()
await testCuaRunCodeDeniedForChiefCoordinator()
await testCuaRunCodeAllowedForWorker()
await testCuaRunCodeAllowedOutsideChief()
await testCuaRunCodeAllowedWhenDisabledOrSwitched()
await testChiefWriteEditAllowedExceptionPaths()
await testChiefWriteEditDeniedProjectFiles()
await testWriteEditAllowedForChiefWorker()
await testWriteEditAllowedOutsideChief()
await testWriteEditUsesLiveWorkingDirectory()
console.log('CHIEF-GUARD-TEST-OK 15 scenarios')
