#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const suites = [
  'tests/folder-test.mjs',
  'tests/guard-test.mjs',
  'tests/audit-test.mjs',
  'tests/preset-test.mjs',
  'tests/canvas-test.mjs',
  'tests/test.mjs',
  'tests/panel-test.mjs',
  'tests/hot-reload-test.mjs',
  'tests/download-test.mjs',
  'tests/patch-test.mjs',
  'tests/failure-test.mjs',
  'tests/optimize-test.mjs'
]

const filter = process.argv[2]?.trim()
const selected = filter
  ? suites.filter(s => s.includes(filter))
  : suites

if (!selected.length) {
  console.error(`No test suites matched filter: ${filter}`)
  process.exit(1)
}

let passed = 0
const startedAt = Date.now()

for (const relPath of selected) {
  const fullPath = path.join(rootDir, relPath)
  const t0 = Date.now()
  console.log(`\n▶ Running ${relPath}`)
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: rootDir,
    stdio: 'inherit'
  })
  const elapsed = Date.now() - t0
  if (res.status !== 0) {
    console.error(`\n✖ FAILED: ${relPath} (exit ${res.status ?? 1}, ${elapsed}ms)`)
    process.exit(res.status || 1)
  }
  passed++
  console.log(`✔ ${relPath} (${elapsed}ms)`)
}

console.log(`\nAll ${passed}/${selected.length} test suites passed in ${((Date.now() - startedAt) / 1000).toFixed(2)}s.`)
