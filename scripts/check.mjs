#!/usr/bin/env node
// Static smoke checks for the dsh-chief bundle. No dependencies.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const read = (relative) => readFileSync(join(root, relative), 'utf8')

const pkg = JSON.parse(read('package.json'))
check(pkg.name === 'dsh-chief', 'package.json name must be dsh-chief')
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json must declare dsh.bundle.patch')
check(existsSync(join(root, 'cordis.patch.yml')), 'cordis.patch.yml is missing')

const patch = read('cordis.patch.yml')
for (const needle of [
  'id: preset-chief',
  'id: chief',
  'name: 总管模式',
  'id: chief-narrow',
  'presetId: chief',
  'guard.mjs',
  'chief-contract',
  'chief-verify',
  'chief-handover',
  'customSkillDirs:',
]) check(patch.includes(needle), `cordis.patch.yml is missing: ${needle}`)
for (const tool of ['write', 'edit', 'list_subagent_models']) {
  check(new RegExp(`^\\s+- ${tool}\\s*$`, 'm').test(patch), `chief-narrow.keep is missing ${tool}`)
}
// `wait_agent` blocks the coordinator's inbox; the chief must end its turn instead.
check(!/^\s+- wait_agent\s*$/m.test(patch), 'chief-narrow.keep must not include wait_agent')
check(!/^\s+'wait_agent',\s*$/m.test(read('presets/chief/guard.mjs')), 'guard.mjs DEFAULT_KEEP must not include wait_agent')
check(/\/dsh-chief\/presets\/chief\/guard\.mjs/.test(patch), 'cordis.patch.yml must point at the chief guard')
check(/\/dsh-chief\/skills\b/.test(patch), 'cordis.patch.yml must point at a dsh-chief skills directory')
check(patch.includes('file://'), 'cordis.patch.yml guard should use a file URL')

// Context caps for the chief preset (also shared by workers). Keep them in sync
// with the table in both READMEs before changing a value here.
for (const needle of [
  'readLimit: 200',
  'readMaxBytes: 8000',
  'grepMaxMatches: 60',
  'grepMaxLineBytes: 1000',
  'globMaxResults: 60',
]) check(patch.includes(needle), `cordis.patch.yml is missing context cap: ${needle}`)
check(patch.includes('回传约定'), 'cordis.patch.yml persona must state the worker report convention')
check(patch.includes('验收方式'), 'cordis.patch.yml persona must state the acceptance mode')
check(
  patch.includes('自验') && patch.includes('独立验收'),
  'cordis.patch.yml persona must describe self and independent verification',
)
check(
  patch.includes('.dsh/chief/.gitignore'),
  'cordis.patch.yml persona must require the self-ignoring dossier .gitignore',
)
check(
  patch.includes('git add -f .dsh/chief'),
  'cordis.patch.yml persona must forbid force-adding the dossier',
)

const guard = 'presets/chief/guard.mjs'
check(existsSync(join(root, guard)), `${guard} is missing`)
check(read(guard).includes("const DEFAULT_PRESET_ID = 'chief'"), 'guard default preset id must be chief')
execFileSync(process.execPath, ['--check', join(root, guard)], { stdio: 'pipe' })
check(existsSync(join(root, 'LICENSE')), 'root LICENSE is missing')
check(!existsSync(join(root, 'LICENSE-third-party-dsh-multitask')), 'third-party license should be gone after the guard rewrite')
check(!read(guard).includes('dsh-multitask'), 'guard.mjs must not reference dsh-multitask')

for (const name of ['chief-contract', 'chief-verify', 'chief-handover']) {
  const path = `skills/${name}/SKILL.md`
  check(existsSync(join(root, path)), `${path} is missing`)
  if (!existsSync(join(root, path))) continue
  const text = read(path)
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/)
  check(Boolean(fm), `${path} has no frontmatter`)
  if (fm) {
    check(new RegExp(`^name:\\s*${name}\\s*$`, 'm').test(fm[1]), `${path} frontmatter name mismatch`)
    check(/^description:\s*\S/m.test(fm[1]), `${path} frontmatter has no description`)
  }
}

const contractSkill = read('skills/chief-contract/SKILL.md')
check(
  contractSkill.includes('回传约定') && contractSkill.includes('1,500'),
  'chief-contract must state the 1,500-character worker report convention',
)
check(
  contractSkill.includes('# 验收方式') && contractSkill.includes('不写或拿不准按独立验收'),
  'chief-contract must include the acceptance mode and its independent default',
)
const verifySkill = read('skills/chief-verify/SKILL.md')
check(
  verifySkill.includes('2,000'),
  'chief-verify must state the 2,000-character verifier report convention',
)
check(
  verifySkill.includes('## 自验') && verifySkill.includes('## 独立验收'),
  'chief-verify must document both self and independent verification',
)
check(
  verifySkill.includes('没写或拿不准按独立验收'),
  'chief-verify must default to independent verification when the mode is absent or uncertain',
)
check(
  contractSkill.includes('.dsh/chief/.gitignore') && contractSkill.includes('git add -f .dsh/chief'),
  'chief-contract must require the dossier .gitignore and the git staging rule',
)

// Dossier cleanup lifecycle. The coordinator follows these rules; the checks
// keep the persona, skills and docs from drifting apart.
for (const needle of [
  '案卷清理',
  '结案清过程证据',
  '阶段收口',
  '.dsh/chief/closures/',
  '.dsh/chief/evidence/<mission-id>/',
]) check(patch.includes(needle), `cordis.patch.yml persona is missing the dossier cleanup rule: ${needle}`)
check(
  patch.includes('其他删除仍先问'),
  'cordis.patch.yml persona must keep other deletions behind user confirmation',
)

const handoverSkill = read('skills/chief-handover/SKILL.md')
for (const needle of [
  '### 结案清证据',
  '### 阶段/项目收口',
  'closures/<YYYY-MM-DD>-<phase>.md',
  'test ! -e',
  '唯一原始数据',
]) check(handoverSkill.includes(needle), `chief-handover is missing the dossier cleanup rule: ${needle}`)

check(
  contractSkill.includes('唯一原始数据') && contractSkill.includes('结案后会'),
  'chief-contract must say evidence is scratch and can hold neither the only source data nor the deliverable',
)
check(
  verifySkill.includes('不要只写「详见') && verifySkill.includes('可复查落点'),
  'chief-verify must make the receipt stand on its own after evidence cleanup',
)
for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md']) {
  const text = read(doc)
  check(
    text.includes('Dossier cleanup') || text.includes('案卷清理'),
    `${doc} must document dossier cleanup`,
  )
}

for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md', 'docs/VERIFY.md']) {
  check(existsSync(join(root, doc)), `${doc} is missing`)
}

if (failures.length > 0) {
  for (const failure of failures) console.error('CHIEF-CHECK-FAIL ' + failure)
  process.exit(1)
}
console.log(`CHIEF-CHECK-OK root=${root}`)
