#!/usr/bin/env bun
/**
 * Build the Bun bootstrap launcher into one executable.
 *
 *   bun scripts/make-bun-bundle.mjs
 *   bun scripts/make-bun-bundle.mjs --target bun-linux-x64 --outfile dist-bun/dsh-tui-linux-x64
 *
 * The resulting executable contains the launcher only (tens of MB). On first
 * run it installs the DSH + dsh-tui runtime with Bun and downloads the private
 * portable Node.js runtime; no global Node.js installation is needed.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

function option(name) {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`)
  return value
}

if (typeof process.versions.bun !== 'string') {
  console.error('make-bun-bundle: run this script with Bun: bun scripts/make-bun-bundle.mjs')
  process.exit(1)
}

const target = option('--target')
const defaultName = process.platform === 'win32' ? 'dsh-tui.exe' : 'dsh-tui'
const outfile = resolve(root, option('--outfile') ?? join('dist-bun', defaultName))
mkdirSync(dirname(outfile), { recursive: true })

const args = ['build', '--compile', join(root, 'scripts', 'bun-launcher.mjs'), '--outfile', outfile]
if (target !== undefined) args.push('--target', target)

console.log(`[dsh-tui-bun] building ${pkg.name}@${pkg.version} -> ${outfile}`)
const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
if (result.error) {
  console.error(`make-bun-bundle: cannot start Bun: ${result.error.message}`)
  process.exit(1)
}
if (result.status !== 0) process.exit(result.status ?? 1)
console.log(`[dsh-tui-bun] built ${(statSync(outfile).size / 1024 / 1024).toFixed(1)} MB: ${outfile}`)
