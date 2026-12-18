#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const extDir = path.join(rootDir, 'extension')
const distDir = path.join(rootDir, 'dist')

const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'))
const version = manifest.version

fs.mkdirSync(distDir, { recursive: true })
const versionedZip = path.join(distDir, `jimeng-queue-v${version}.zip`)
const latestZip = path.join(distDir, 'jimeng-queue.zip')

for (const z of [versionedZip, latestZip]) {
  if (fs.existsSync(z)) fs.unlinkSync(z)
}

function packWithZipCli(targetZip) {
  const res = spawnSync('zip', ['-q', '-r', targetZip, '.', '-x', '*.DS_Store', '__MACOSX/*'], {
    cwd: extDir,
    encoding: 'utf8'
  })
  return res.status === 0
}

function packWithPython(targetZip) {
  const py = [
    'import os, sys, zipfile',
    'src, out = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:',
    '    for root, dirs, files in os.walk(src):',
    '        dirs[:] = sorted(d for d in dirs if not d.startswith("."))',
    '        for fn in sorted(files):',
    '            if fn.startswith("."): continue',
    '            fp = os.path.join(root, fn)',
    '            zf.write(fp, os.path.relpath(fp, src))'
  ].join('\n')
  for (const cmd of ['python3', 'python']) {
    const res = spawnSync(cmd, ['-c', py, extDir, targetZip], { encoding: 'utf8' })
    if (res.status === 0) return true
  }
  return false
}

const ok = packWithZipCli(versionedZip) || packWithPython(versionedZip)
if (!ok || !fs.existsSync(versionedZip)) {
  console.error('✖ Failed to create extension zip archive (neither `zip` nor `python3` succeeded).')
  process.exit(1)
}

fs.copyFileSync(versionedZip, latestZip)

const buf = fs.readFileSync(versionedZip)
const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
const kb = (buf.length / 1024).toFixed(1)

console.log(`✔ Packed extension v${version}:`)
console.log(`  - ${path.relative(rootDir, versionedZip)} (${kb} KB)`)
console.log(`  - ${path.relative(rootDir, latestZip)}`)
console.log(`  - SHA-256: ${sha256}`)
