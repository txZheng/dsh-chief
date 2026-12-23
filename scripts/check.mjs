#!/usr/bin/env node
// Static smoke checks for the dsh-chief bundle. No dependencies.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const pkg = JSON.parse(read('package.json'))
check(pkg.name === 'dsh-chief', 'package.json name must be dsh-chief')
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json must declare dsh.bundle.patch')
check(!pkg.files?.includes('skills'), 'package.json files must not ship the removed skills directory')
check(pkg.description?.includes('Timeline'), 'package.json description must name the Timeline-based workflow')

const patch = read('cordis.patch.yml')
for (const needle of [
  'id: preset-chief',
  'id: chief',
  'name: 总管模式',
  'id: chief-narrow',
  'presetId: chief',
  'maxSendPerWorker: 2',
  'guard.mjs',
  'file://',
]) check(patch.includes(needle), `cordis.patch.yml is missing: ${needle}`)

for (const tool of ['write', 'edit', 'list_subagent_models', 'antigravity', 'list_antigravity_models']) {
  check(new RegExp(`^\\s+- ${tool}\\s*$`, 'm').test(patch), `chief-narrow.keep is missing ${tool}`)
}
check(!/^\s+- wait_agent\s*$/m.test(patch), 'chief-narrow.keep must not include wait_agent')

const guard = 'presets/chief/guard.mjs'
check(existsSync(join(root, guard)), `${guard} is missing`)
const guardText = read(guard)
check(!/^\s+'wait_agent',\s*$/m.test(guardText), 'guard.mjs DEFAULT_KEEP must not include wait_agent')
check(guardText.includes("'bash'"), 'guard.mjs DEFAULT_KEEP must keep guarded read-only bash')
check(guardText.includes('coordinatorBashDenied'), 'guard.mjs must guard coordinator bash commands')
check(guardText.includes('coordinatorSendDenied'), 'guard.mjs must cap send_message reuse per worker')
check(guardText.includes('ANTIGRAVITY_PLAN_DENY_REASON'), 'guard.mjs must block antigravity mode: plan at pre-execute')
check(guardText.includes("cmd === 'agy'") && guardText.includes("tokens[1] !== 'usage'"), 'guard.mjs must allow read-only agy usage')
check(patch.includes('agy usage'), 'cordis.patch.yml persona must document quota-aware routing via agy usage')
check(guardText.includes("const DEFAULT_PRESET_ID = 'chief'"), 'guard default preset id must be chief')
execFileSync(process.execPath, ['--check', join(root, guard)], { stdio: 'pipe' })

for (const tool of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
  check(guardText.includes(`'${tool}'`), `guard.mjs DEFAULT_KEEP is missing ${tool}`)
}
check(patch.includes('todo_write'), 'cordis.patch.yml persona must keep the Todo fallback')
check(patch.includes('没有 Timeline 工具时'), 'cordis.patch.yml persona must scope todo_write to the no-Timeline fallback')

// Core workflow anchors (v1.0: guarded read-only bash, capped worker reuse, on-demand Timeline, lean verification).
for (const needle of [
  '只读/验真 `bash`',
  '单 worker 最多续接 2 次',
  '默认不建 Timeline 树',
  'timeline_tree',
  'timeline_tasks',
  'create_goal',
  '默认不写案卷',
  '.dsh/chief/notes.md',
  '.dsh/chief/next.md',
  '.dsh/chief/.gitignore',
  '回传约定',
  '不设字数上限',
  '不为压缩字数反复改写或删证据',
  '默认主控自验',
  '独立验收',
  '不要轮询',
  '总管禁用 `cua_run_code`',
]) check(patch.includes(needle), `cordis.patch.yml persona is missing workflow rule: ${needle}`)

const replyCap = /(?<!\d)(?:1,500|2,000)/
check(!replyCap.test(patch), 'cordis.patch.yml still caps worker report length')
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md']) {
  const text = read(doc)
  check(!replyCap.test(text), `${doc} still carries a worker reply character cap`)
  check(!text.includes('回传超长就让它改短'), `${doc} still tells the lead to shorten worker replies`)
}

// The old mandatory dossier workflow, its paths, and its skills are gone.
for (const forbidden of [
  'chief-contract', 'chief-handover', 'chief-verify',
  '.dsh/chief/missions/', '.dsh/chief/evidence/', '.dsh/chief/closures/',
  'ledger.md', '案卷清理',
]) check(!patch.includes(forbidden), `cordis.patch.yml still references removed dossier item: ${forbidden}`)
check(!patch.includes('/dsh-chief/skills'), 'cordis.patch.yml must not load a dsh-chief skills directory')
check(!existsSync(join(root, 'skills')), 'skills directory must be removed')

// Context caps alignment.
for (const needle of [
  'readLimit: 500',
  'readMaxBytes: 32000',
  'grepMaxMatches: 60',
  'grepMaxLineBytes: 1000',
  'globMaxResults: 60',
  'thresholdChars: 16384',
]) check(patch.includes(needle), `cordis.patch.yml is missing context cap: ${needle}`)
check(patch.includes('read 500 行 / 32,000 字符'), 'cordis.patch.yml persona must quote the raised read caps')
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md']) {
  const cap = doc === 'README.md' ? '500 lines / 32,000 chars' : '500 行 / 32,000 字符'
  check(read(doc).includes(cap), `${doc} must quote the raised read caps`)
}

// Guard pre-execute checks.
check(/ctx\.on\('tools\/pre-execute'/.test(guardText), 'guard.mjs must register a tools/pre-execute waterfall listener')
check(/name\s*===\s*'cua_run_code'/.test(guardText), 'guard.mjs must guard cua_run_code by name')
check(guardText.includes("kind: 'deny'"), 'guard.mjs must return a deny decision')
check(!/^\s+'cua_run_code',\s*$/m.test(guardText), 'guard.mjs DEFAULT_KEEP must not include cua_run_code')
check(!/^\s+- cua_run_code\s*$/m.test(patch), 'chief-narrow.keep must not include cua_run_code')

const homeAgents = join(homedir(), '.dsh', 'AGENTS.md')
if (existsSync(homeAgents)) {
  const homeAgentsText = readFileSync(homeAgents, 'utf8')
  check(!homeAgentsText.includes('总管禁用 `cua_run_code`'), 'home AGENTS.md must not carry the cua_run_code ban')
  check(!homeAgentsText.includes('总管模式（chief preset）边界'), 'home AGENTS.md must not carry the chief preset boundary section')
}

check(existsSync(join(root, 'LICENSE')), 'root LICENSE is missing')
check(!existsSync(join(root, 'LICENSE-third-party-dsh-multitask')), 'third-party license should be gone')
check(!guardText.includes('dsh-multitask'), 'guard.mjs must not reference dsh-multitask')

for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md', 'docs/VERIFY.md']) {
  check(existsSync(join(root, doc)), `${doc} is missing`)
  const text = read(doc)
  check(text.includes('cua_run_code'), `${doc} must describe the cua_run_code guard`)
  check(text.includes('pre-execute'), `${doc} must state the guard runs at pre-execute dispatch`)
}
check(read('docs/VERIFY.md').includes('真机'), 'docs/VERIFY.md must retain a real-machine verification section')

const scenarioCount = read('scripts/guard.test.mjs').match(/console\.log\('CHIEF-GUARD-TEST-OK (\d+) scenarios'\)/)?.[1]
check(Boolean(scenarioCount), 'guard.test.mjs must print CHIEF-GUARD-TEST-OK <n> scenarios')
if (scenarioCount) {
  for (const doc of ['README.md', 'README.zh.md']) {
    check(read(doc).includes(`CHIEF-GUARD-TEST-OK ${scenarioCount} scenarios`), `${doc} quotes a stale guard scenario count`)
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error('CHIEF-CHECK-FAIL ' + failure)
  process.exit(1)
}
console.log(`CHIEF-CHECK-OK root=${root}`)
