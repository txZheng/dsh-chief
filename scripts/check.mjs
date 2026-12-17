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

for (const doc of ['README.md', 'README.zh.md', 'docs/DESIGN.md', 'docs/VERIFY.md']) {
  check(existsSync(join(root, doc)), `${doc} is missing`)
}

if (failures.length > 0) {
  for (const failure of failures) console.error('CHIEF-CHECK-FAIL ' + failure)
  process.exit(1)
}
console.log(`CHIEF-CHECK-OK root=${root}`)
