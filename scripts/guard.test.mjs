#!/usr/bin/env node
// Mock-Context tests for presets/chief/guard.mjs. No DSH runtime needed.
import assert from 'node:assert/strict'
import { apply } from '../presets/chief/guard.mjs'

function setup() {
  const listeners = new Map()
  const agents = []
  let reentrant = 0

  const ctx = {
    logger: { info() {}, warn() {} },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(fn)
      return () => listeners.get(event)?.delete(fn)
    },
    effect(fn) { fn() },
    get(name) {
      if (name === 'agentPresets') return registry
      if (name === 'agents') return { list: () => [...agents], get: (id) => agents.find(a => a.id === id) }
      if (name === 'tools') return { getAll: (agent) => agent.ctx.tools.getAll(agent) }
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

  function makeAgent({ id, owner, recorded = owner, child = false, initial = ['read', 'write', 'bash', 'web_search', 'plugin_manager'] }) {
    let restricted = new Set()
    const agent = {
      id,
      session: { id, recorded, header: { agentPreset: recorded, ...(child ? { origin: 'subagent', delegationDepth: 1 } : {}) } },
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

  return { ctx, emit, makeAgent, agents, get reentrant() { return reentrant } }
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

testBasicNarrowing()
testNewToolAndPresetSwitch()
testInitialFallbackAndDispose()
testDisabled()
testWaitAgentWithheld()
testTimelineToolsKept()
console.log('CHIEF-GUARD-TEST-OK 6 scenarios')
