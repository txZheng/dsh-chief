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

  assert.deepEqual(main.__denied().sort(), ['plugin_manager', 'web_search'])
  assert.deepEqual(worker.__denied(), [])
  assert.deepEqual(standard.__denied(), [])
  assert.ok(!main.__denied().includes('read'))
  assert.ok(!main.__denied().includes('write'))
  assert.ok(!main.__denied().includes('bash'))
  assert.equal(s.reentrant, 1, 'a self-triggered tools/change must not cause a second restrict call')
}

function testNewToolAndPresetSwitch() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.__denied().sort(), ['plugin_manager', 'web_search'])

  main.__base.push('dynamic_tool')
  s.emit('tools/change')
  assert.ok(main.__denied().includes('dynamic_tool'))

  main.ctx.owner = 'standard'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(main.__denied(), [], 'switching away must lift the restriction')

  main.ctx.owner = 'chief'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(main.__denied().sort(), ['dynamic_tool', 'plugin_manager', 'web_search'])
}

function testInitialFallbackAndDispose() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: undefined, recorded: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.deepEqual(main.__denied().sort(), ['plugin_manager', 'web_search'])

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

  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true, initial: [...roster] })
  s.emit('agent/created', { agent: worker })
  assert.deepEqual(worker.__denied(), [])
  assert.deepEqual(worker.ctx.tools.getAll().map(t => t.name), ['read', 'write', 'wait_agent'])
}

function testTimelineToolsKept() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const roster = [
    'read', 'write', 'edit', 'bash',
    'timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply',
    'todo_write', 'create_goal', 'get_goal', 'update_goal',
    'plugin_manager',
  ]
  const main = s.makeAgent({ id: 'main', owner: 'chief', initial: roster })
  s.emit('agent/created', { agent: main })

  assert.deepEqual(main.__denied().sort(), ['plugin_manager'])
  assert.deepEqual(
    main.ctx.tools.getAll().map(t => t.name),
    roster.filter(name => name !== 'plugin_manager'),
  )
  assert.ok(main.__denied().every(name => !name.startsWith('timeline_')))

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
  assert.equal(decision.kind, 'deny')
  assert.match(decision.reason, /cua_run_code/)
  assert.match(decision.reason, /总管禁用/)
  assert.match(decision.reason, /定时器|sleep/)
  assert.match(decision.reason, /shell/)
  assert.match(decision.reason, /派单后结束回合/)

  assert.deepEqual(await s.callPreExecute({ name: 'read', agent: main }), { kind: 'allow' })
}

async function testCuaRunCodeAllowedForWorker() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  s.emit('agent/created', { agent: worker })
  assert.deepEqual(await s.callPreExecute({ name: 'cua_run_code', agent: worker }), { kind: 'allow' })
}

async function testCuaRunCodeAllowedOutsideChief() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: standard })
  assert.deepEqual(await s.callPreExecute({ name: 'cua_run_code', agent: standard }), { kind: 'allow' })
}

async function testCuaRunCodeAllowedWhenDisabledOrSwitched() {
  const off = setup()
  apply(off.ctx, { presetId: 'chief', enabled: false })
  const disabled = off.makeAgent({ id: 'off', owner: 'chief' })
  off.emit('agent/created', { agent: disabled })
  assert.deepEqual(await off.callPreExecute({ name: 'cua_run_code', agent: disabled }), { kind: 'allow' })

  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })
  assert.equal((await s.callPreExecute({ name: 'cua_run_code', agent: main })).kind, 'deny')

  main.ctx.owner = 'standard'
  s.emit('agent-preset/selected', 'main')
  assert.deepEqual(await s.callPreExecute({ name: 'cua_run_code', agent: main }), { kind: 'allow' })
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
      assert.deepEqual(await s.callPreExecute(writeExec(name, main, { file_path })), { kind: 'allow' })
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
      assert.equal(decision.kind, 'deny')
      assert.match(decision.reason, WRITE_EDIT_DENY_REASON)
    }
  }
  for (const name of ['write', 'edit']) {
    const decision = await s.callPreExecute(writeExec(name, main, {}))
    assert.equal(decision.kind, 'deny')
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
      assert.deepEqual(await s.callPreExecute(writeExec(name, worker, { file_path })), { kind: 'allow' })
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
        assert.deepEqual(await s.callPreExecute(writeExec(name, agent, { file_path })), { kind: 'allow' })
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
  assert.deepEqual(await s.callPreExecute(writeExec('write', main, { file_path: '.dsh/chief/notes.md' })), { kind: 'allow' })
  const stale = await s.callPreExecute(writeExec('write', main, { file_path: '/workspace/.dsh/chief/notes.md' }))
  assert.equal(stale.kind, 'deny')
  assert.match(stale.reason, WRITE_EDIT_DENY_REASON)
}

const BASH_DENY_RE = /总管 bash 仅限只读核对与确定性本地门禁/

async function testChiefBashReadOnlyAndVerifyAllowed() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })

  const allowed = [
    'git status -sb',
    'git diff --stat',
    'git -C /repo log -n 5 --oneline',
    'git tag -l',
    'git branch -a',
    'ls -la && pwd',
    'git log -n 10 --oneline | head -n 5',
    'npm run check',
    'npm --prefix /repo run test',
    'python3 selftest.py',
    'pytest -q',
    'node --check presets/chief/guard.mjs',
    'node scripts/check.mjs && node scripts/guard.test.mjs',
    'ls -la /tmp/missing 2>/dev/null || true',
    'git -C /repo status --short 2>&1 | head -n 20',
    '/Users/sugar/anaconda3/envs/pytorch/bin/python -B -m pytest -q tests/',
    'grep -n "P1b\\|HiDPI" /tmp/test.log | head -n 20',
    'grep -E "def (connect|init_schema)" src/store.py',
    'agy usage',
    'agy usage --json',
    'agy usage --output-format json',
    "shasum -a 256 database/power_catalog.db database/forecast.db; echo '--- git status'; git status --short; echo '--- diff check'; git diff --check; git log --oneline --name-only -3 | head -n 30",
    "git remote -v; git show-ref --tags; git config --list --local; git for-each-ref refs/tags --format='%(refname:short)'",
    "sed -n '1,20p' README.md",
    "find . -maxdepth 3 -not -path '*/.git/*' | head -n 50",
  ]
  for (const command of allowed) {
    assert.deepEqual(
      await s.callPreExecute({ name: 'bash', agent: main, arguments: { command } }),
      { kind: 'allow' },
      `chief bash should allow read-only/check command: ${command}`,
    )
  }
}

async function testChiefBashMutationsAndBypassDenied() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  s.emit('agent/created', { agent: main })

  const denied = [
    '',
    'git add .',
    'git commit -m "test"',
    'git push origin main',
    'git tag v1.0.0',
    'git branch -D feat',
    'rm -rf /tmp/x',
    'echo hi > out.txt',
    'git status && rm -f a.txt',
    'echo $(whoami)',
    'echo "$(whoami)"',
    'echo `id`',
    'echo "`id`"',
    'echo hi 2> err.txt',
    'agy -p "hello"',
    'agy login',
    'agy plugin install foo',
    'git remote add origin https://example.com/a.git',
    'git config user.name foo',
    "sed -i '' 's/a/b/g' README.md",
    'find . -name "*.tmp" -delete',
    'find . -exec rm {} +',
    'sleep 5',
    'curl https://example.com',
    'python3 -c "print(1)"',
    'npm install lodash',
    'git status &',
  ]
  for (const command of denied) {
    const decision = await s.callPreExecute({ name: 'bash', agent: main, arguments: { command } })
    assert.equal(decision.kind, 'deny', `chief bash must deny: ${command}`)
    assert.match(decision.reason, BASH_DENY_RE)
  }
}

async function testBashUnrestrictedForWorkerAndOtherPresets() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: worker })
  s.emit('agent/created', { agent: standard })

  for (const agent of [worker, standard]) {
    for (const command of ['git commit -m "ok"', 'git push origin main', 'echo hi > f.txt']) {
      assert.deepEqual(
        await s.callPreExecute({ name: 'bash', agent, arguments: { command } }),
        { kind: 'allow' },
      )
    }
  }
}

async function testChiefSendMessageCapPerWorker() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief', maxSendPerWorker: 2 })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: main })
  s.emit('agent/created', { agent: worker })
  s.emit('agent/created', { agent: standard })

  // Coordinator gets up to 2 send_message calls per worker; 3rd is denied.
  assert.deepEqual(await s.callPreExecute({ name: 'send_message', agent: main, arguments: { agent: 'w1', message: '1' } }), { kind: 'allow' })
  assert.deepEqual(await s.callPreExecute({ name: 'send_message', agent: main, arguments: { agent: 'w1', message: '2' } }), { kind: 'allow' })
  const third = await s.callPreExecute({ name: 'send_message', agent: main, arguments: { agent: 'w1', message: '3' } })
  assert.equal(third.kind, 'deny')
  assert.match(third.reason, /已续接达上限（2 次）/)

  // A different worker has its own independent counter.
  assert.deepEqual(await s.callPreExecute({ name: 'send_message', agent: main, arguments: { agent: 'w2', message: '1' } }), { kind: 'allow' })

  // Workers and non-chief presets are never capped.
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(await s.callPreExecute({ name: 'send_message', agent: worker, arguments: { agent: 'lead', message: String(i) } }), { kind: 'allow' })
    assert.deepEqual(await s.callPreExecute({ name: 'send_message', agent: standard, arguments: { agent: 'w1', message: String(i) } }), { kind: 'allow' })
  }
}

async function testChiefAntigravityPlanModeDenied() {
  const s = setup()
  apply(s.ctx, { presetId: 'chief' })
  const main = s.makeAgent({ id: 'main', owner: 'chief' })
  const worker = s.makeAgent({ id: 'worker', owner: 'chief', child: true })
  const standard = s.makeAgent({ id: 'std', owner: 'standard' })
  s.emit('agent/created', { agent: main })
  s.emit('agent/created', { agent: worker })
  s.emit('agent/created', { agent: standard })

  const denied = await s.callPreExecute({ name: 'antigravity', agent: main, arguments: { slot: 'fast', mode: 'plan', prompt: 'x' } })
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /禁止向 antigravity 传 mode: "plan"/)

  // Omitted mode or mode: 'auto' is allowed.
  assert.deepEqual(await s.callPreExecute({ name: 'antigravity', agent: main, arguments: { slot: 'fast', prompt: 'x' } }), { kind: 'allow' })
  assert.deepEqual(await s.callPreExecute({ name: 'antigravity', agent: main, arguments: { slot: 'deep', mode: 'auto', prompt: 'x' } }), { kind: 'allow' })

  // Other presets / workers are unaffected.
  assert.deepEqual(await s.callPreExecute({ name: 'antigravity', agent: worker, arguments: { slot: 'fast', mode: 'plan', prompt: 'x' } }), { kind: 'allow' })
  assert.deepEqual(await s.callPreExecute({ name: 'antigravity', agent: standard, arguments: { slot: 'fast', mode: 'plan', prompt: 'x' } }), { kind: 'allow' })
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
await testChiefBashReadOnlyAndVerifyAllowed()
await testChiefBashMutationsAndBypassDenied()
await testBashUnrestrictedForWorkerAndOtherPresets()
await testChiefSendMessageCapPerWorker()
await testChiefAntigravityPlanModeDenied()
console.log('CHIEF-GUARD-TEST-OK 20 scenarios')
