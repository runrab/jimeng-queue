#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const extDir = path.join(rootDir, 'extension')

let errors = 0
function fail(msg) {
  console.error(`✖ ${msg}`)
  errors++
}
function ok(msg) {
  console.log(`✔ ${msg}`)
}

function collectFiles(dir, exts) {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(full, exts))
    else if (exts.some(ext => entry.name.endsWith(ext))) out.push(full)
  }
  return out.sort()
}

// 1. Validate JS/MJS syntax across extension/, scripts/, and tests/
const jsFiles = [
  ...collectFiles(extDir, ['.js']),
  ...collectFiles(path.join(rootDir, 'scripts'), ['.mjs', '.js']),
  ...collectFiles(path.join(rootDir, 'tests'), ['.mjs', '.js'])
]
for (const file of jsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (res.status !== 0) {
    fail(`Syntax error in ${path.relative(rootDir, file)}:\n${res.stderr || res.stdout}`)
  }
}
if (!errors) ok(`Syntax check passed (${jsFiles.length} JS/MJS files)`)

// 2. Validate manifest.json structure & referenced assets
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'))

if (manifest.manifest_version !== 3) fail(`Expected manifest_version 3, got ${manifest.manifest_version}`)
if (!/^\d+\.\d+\.\d+$/.test(manifest.version || '')) fail(`Invalid manifest version: ${manifest.version}`)

const expectedFiles = new Set()
if (manifest.background?.service_worker) expectedFiles.add(manifest.background.service_worker)
for (const cs of manifest.content_scripts || []) {
  for (const js of cs.js || []) expectedFiles.add(js)
  for (const css of cs.css || []) expectedFiles.add(css)
}
for (const iconPath of Object.values(manifest.icons || {})) expectedFiles.add(iconPath)
if (manifest.action?.default_icon && typeof manifest.action.default_icon === 'object') {
  for (const iconPath of Object.values(manifest.action.default_icon)) expectedFiles.add(iconPath)
}
if (!manifest.icons || !manifest.icons['128']) fail('manifest.json must declare icons including 128px')

for (const rel of expectedFiles) {
  const target = path.join(extDir, rel)
  if (!fs.existsSync(target)) fail(`Missing file referenced by manifest.json: extension/${rel}`)
}
ok(`manifest.json validated (${expectedFiles.size} referenced extension assets present)`)

// 3. Verify version synchronization across package.json, manifest.json, queue.js, and bridge.js
const expectedVer = manifest.version
if (pkg.version !== expectedVer) {
  fail(`Version mismatch: package.json (${pkg.version}) !== extension/manifest.json (${expectedVer})`)
}
const queueJs = fs.readFileSync(path.join(extDir, 'queue.js'), 'utf8')
const bridgeJs = fs.readFileSync(path.join(extDir, 'bridge.js'), 'utf8')
if (!queueJs.includes(`'${expectedVer}'`)) {
  fail(`extension/queue.js fallback VERSION does not match ${expectedVer}`)
}
if (!bridgeJs.includes(`version:'${expectedVer}'`)) {
  fail(`extension/bridge.js version does not match ${expectedVer}`)
}
ok(`Version consistency verified (${expectedVer})`)

// 4. Hygiene check: ensure no hardcoded local home paths or private placeholders slip in
const textFiles = [
  ...collectFiles(extDir, ['.js', '.html', '.css', '.json']),
  ...collectFiles(path.join(rootDir, 'scripts'), ['.mjs', '.js']),
  ...collectFiles(path.join(rootDir, 'tests'), ['.mjs', '.py']),
  ...collectFiles(path.join(rootDir, 'docs'), ['.md']),
  ...collectFiles(path.join(rootDir, 'examples'), ['.md', '.txt']),
  path.join(rootDir, 'README.md'),
  path.join(rootDir, 'CHANGELOG.md'),
  path.join(rootDir, 'CONTRIBUTING.md'),
  path.join(rootDir, 'SECURITY.md')
].filter(f => fs.existsSync(f))

const forbiddenPatterns = [
  { re: /\/Users\/[A-Za-z0-9._-]+\//, label: 'hardcoded macOS /Users/ path' },
  { re: /C:\\Users\\[A-Za-z0-9._-]+\\/, label: 'hardcoded Windows user path' }
]
for (const file of textFiles) {
  const content = fs.readFileSync(file, 'utf8')
  for (const { re, label } of forbiddenPatterns) {
    if (re.test(content)) {
      fail(`Hygiene check failed in ${path.relative(rootDir, file)}: found ${label}`)
    }
  }
}
ok(`Repository hygiene check passed (${textFiles.length} files scanned)`)

if (errors > 0) {
  console.error(`\nCheck failed with ${errors} error(s).`)
  process.exit(1)
}
console.log('\nAll static checks passed.')
