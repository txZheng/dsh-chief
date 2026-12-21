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
  'guard.mjs',
  'file://',
]) check(patch.includes(needle), `cordis.patch.yml is missing: ${needle}`)

// The coordinator keeps direct writes only for the two documented exceptions.
for (const tool of ['write', 'edit', 'list_subagent_models']) {
  check(new RegExp(`^\\s+- ${tool}\\s*$`, 'm').test(patch), `chief-narrow.keep is missing ${tool}`)
}
check(!/^\s+- wait_agent\s*$/m.test(patch), 'chief-narrow.keep must not include wait_agent')
check(!/^\s+'wait_agent',\s*$/m.test(read('presets/chief/guard.mjs')), 'guard.mjs DEFAULT_KEEP must not include wait_agent')

// Timeline is the primary task list; todo_write is only a fallback when Timeline is unavailable.
for (const tool of ['timeline_tree', 'timeline_tasks', 'timeline_pull', 'timeline_read', 'timeline_reply']) {
  check(read('presets/chief/guard.mjs').includes(`'${tool}'`), `guard.mjs DEFAULT_KEEP is missing ${tool}`)
}
check(patch.includes('todo_write'), 'cordis.patch.yml persona must keep the Todo fallback')
check(patch.includes('没有 Timeline 工具时'), 'cordis.patch.yml persona must scope todo_write to the no-Timeline fallback')

// Workflow anchors: goal + Timeline, optional notes only, structured verification and worker reports.
for (const needle of [
  'Timeline',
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
  '自验',
  '独立验收',
  '不要轮询',
]) check(patch.includes(needle), `cordis.patch.yml persona is missing workflow rule: ${needle}`)

// Worker reports carry evidence, not a character quota: a hard cap made workers
// rewrite and re-count their replies instead of finishing the investigation.
// Match the cap numbers as standalone values: the raised read cap "32,000" is
// legitimate and must not be mistaken for the old "2,000"-character reply cap.
const replyCap = /(?<!\d)(?:1,500|2,000)/
check(!replyCap.test(patch), 'cordis.patch.yml still caps worker report length')
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md']) {
  const text = read(doc)
  check(!replyCap.test(text), `${doc} still carries a worker reply character cap`)
  check(!text.includes('回传超长就让它改短'), `${doc} still tells the lead to shorten worker replies`)
}

// Workers are fresh by default. Reusing a worker is limited to steering a
// running worker, returning a defect in the same task, or continuing an
// unfinished thread; delivered work moves to a fresh worker and verifiers are
// never reused. These checks keep the persona and bilingual docs aligned.
for (const needle of [
  '默认新开 worker',
  '`send_message` 仅用于',
  '运行中的 worker 补要求',
  '同一任务的缺陷发回原 worker 返工',
  '同一未完成线程',
  '已交付后进入下一阶段',
  '一律新开 `subagent`',
  '`subagent_fork` 默认不用',
  '独立验收不复用原验收员',
]) check(patch.includes(needle), `cordis.patch.yml persona is missing worker reuse rule: ${needle}`)
for (const forbidden of [
  '用于补要求或查看已有 worker',
  '失败发回原 worker 返工，范围变大就升级为独立验收',
]) check(!patch.includes(forbidden), `cordis.patch.yml persona still encourages reuse by default: ${forbidden}`)

for (const needle of [
  '默认新开 `subagent`',
  '`send_message` 只用于三种续接',
  '运行中补要求',
  '同一任务缺陷发回原 worker 返工',
  '同一未完成线程',
  '独立验收不复用原验收员',
  '`subagent_fork` 默认不用',
]) {
  check(read('README.zh.md').includes(needle), `README.zh.md is missing worker reuse rule: ${needle}`)
  check(read('docs/DESIGN.md').includes(needle), `docs/DESIGN.md is missing worker reuse rule: ${needle}`)
}
for (const needle of [
  'fresh `subagent`',
  '`send_message` to continue an existing worker only in three cases',
  'adding a requirement to a running worker',
  'sending a defect in the same task back to the original worker',
  'resuming the same unfinished thread',
  'Independent verification does not reuse the previous verifier',
  '`subagent_fork` is not used by default',
]) check(read('README.md').includes(needle), `README.md is missing worker reuse rule: ${needle}`)

// Verification split: the lead self-checks small items and conventional work
// with a deterministic script gate; independent verification is reserved for
// design/architecture judgment, cross-module regression, missing gates,
// uncertain or expanded scope, and irreversible or external-touching work.
// The persona and all three docs must stay aligned on both boundaries.
const zhVerificationRules = [
  '主控自验',
  '有确定性脚本门禁的常规开发',
  '`npm run check`、`pytest`、`selftest.py`',
  '退出码 0',
  '`git diff --stat`',
  '不再强制另开 fresh 独立验收员',
  '设计/架构判断',
  '跨模块行为回归',
  '没有自动化门禁',
  '范围扩大或拿不准',
  '不涉对外/发布/花钱/删除/改配置/密钥',
]
const enVerificationRules = [
  'Lead self-check',
  'deterministic script gate',
  '`npm run check`',
  '`pytest`',
  '`selftest.py`',
  'exits 0',
  '`git diff --stat`',
  'no fresh verifier required',
  'design/architecture judgment',
  'cross-module behavior regression',
  'no automated gate',
  'expanded or uncertain scope',
  'no external send/publish/spend/delete/config/keys',
]
for (const needle of zhVerificationRules) {
  check(patch.includes(needle), `cordis.patch.yml persona is missing verification rule: ${needle}`)
}
for (const doc of ['README.zh.md', 'docs/DESIGN.md']) {
  for (const needle of zhVerificationRules) {
    check(read(doc).includes(needle), `${doc} is missing verification rule: ${needle}`)
  }
}
for (const needle of enVerificationRules) {
  check(read('README.md').includes(needle), `README.md is missing verification rule: ${needle}`)
}

// The old mandatory dossier workflow, its paths, and its skills are gone.
for (const forbidden of [
  'chief-contract', 'chief-handover', 'chief-verify',
  '.dsh/chief/missions/', '.dsh/chief/evidence/', '.dsh/chief/closures/',
  'ledger.md', '案卷清理',
]) check(!patch.includes(forbidden), `cordis.patch.yml still references removed dossier item: ${forbidden}`)
check(!patch.includes('/dsh-chief/skills'), 'cordis.patch.yml must not load a dsh-chief skills directory')
check(!existsSync(join(root, 'skills')), 'skills directory must be removed')

for (const doc of ['README.md', 'README.zh.md']) {
  const text = read(doc)
  check(text.includes('Timeline'), `${doc} must describe the Timeline workflow`)
  check(!text.includes('chief-contract') && !text.includes('chief-handover') && !text.includes('chief-verify'), `${doc} still references removed skills`)
}

// Context caps for the chief preset (also shared by workers). Keep them in sync
// with the table in both READMEs before changing a value here.
for (const needle of [
  'readLimit: 500',
  'readMaxBytes: 32000',
  'grepMaxMatches: 60',
  'grepMaxLineBytes: 1000',
  'globMaxResults: 60',
]) check(patch.includes(needle), `cordis.patch.yml is missing context cap: ${needle}`)
for (const oldCap of ['readLimit: 200', 'readMaxBytes: 8000']) {
  check(!patch.includes(oldCap), `cordis.patch.yml still carries the old read cap: ${oldCap}`)
}
check(patch.includes('read 500 行 / 32,000 字符'), 'cordis.patch.yml persona must quote the raised read caps')
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md']) {
  const cap = doc === 'README.md' ? '500 lines / 32,000 chars' : '500 行 / 32,000 字符'
  const oldCap = doc === 'README.md' ? '200 lines / 8,000 chars' : '200 行 / 8,000 字符'
  check(read(doc).includes(cap), `${doc} must quote the raised read caps`)
  check(!read(doc).includes(oldCap), `${doc} still quotes the old read caps`)
}

const guard = 'presets/chief/guard.mjs'
check(existsSync(join(root, guard)), `${guard} is missing`)
check(read(guard).includes("const DEFAULT_PRESET_ID = 'chief'"), 'guard default preset id must be chief')
execFileSync(process.execPath, ['--check', join(root, guard)], { stdio: 'pipe' })
check(existsSync(join(root, 'LICENSE')), 'root LICENSE is missing')
check(!existsSync(join(root, 'LICENSE-third-party-dsh-multitask')), 'third-party license should be gone after the guard rewrite')
check(!read(guard).includes('dsh-multitask'), 'guard.mjs must not reference dsh-multitask')

// `cua_run_code` is registered on dsh-cua's private child scope, so a narrow
// roster cannot hide it. The coordinator is denied at pre-execute dispatch;
// workers and other presets keep the tool. Docs must not claim header removal.
const guardText = read(guard)
check(/ctx\.on\('tools\/pre-execute'/.test(guardText), 'guard.mjs must register a tools/pre-execute waterfall listener')
check(/name\s*===\s*'cua_run_code'/.test(guardText), 'guard.mjs must guard cua_run_code by name')
check(guardText.includes("kind: 'deny'"), 'guard.mjs must return a deny decision')
check(!/^\s+'cua_run_code',\s*$/m.test(guardText), 'guard.mjs DEFAULT_KEEP must not include cua_run_code')
check(!/^\s+- cua_run_code\s*$/m.test(patch), 'chief-narrow.keep must not include cua_run_code')
check(patch.includes('总管禁用 `cua_run_code`'), 'cordis.patch.yml persona must state the cua_run_code ban')
// Home AGENTS.md is a local developer file; CI runners have no such file, so its absence is skipped.
const homeAgents = join(homedir(), '.dsh', 'AGENTS.md')
if (existsSync(homeAgents)) {
  const homeAgentsText = readFileSync(homeAgents, 'utf8')
  check(!homeAgentsText.includes('总管禁用 `cua_run_code`'), 'home AGENTS.md must not carry the cua_run_code ban (chief persona owns it)')
  check(!homeAgentsText.includes('总管模式（chief preset）边界'), 'home AGENTS.md must not carry the chief preset boundary section')
}
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md', 'docs/VERIFY.md']) {
  const text = read(doc)
  check(text.includes('cua_run_code'), `${doc} must describe the cua_run_code guard`)
  check(text.includes('pre-execute'), `${doc} must state the guard runs at pre-execute dispatch`)
}

for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md', 'docs/VERIFY.md']) {
  check(existsSync(join(root, doc)), `${doc} is missing`)
}
check(read('docs/DESIGN.md').includes('Timeline'), 'docs/DESIGN.md must describe the Timeline workflow')
check(read('docs/VERIFY.md').includes('真机'), 'docs/VERIFY.md must retain a real-machine verification section')

// Keep the scenario count quoted by both READMEs aligned with the test itself.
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
