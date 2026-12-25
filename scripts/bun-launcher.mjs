#!/usr/bin/env bun
/**
 * dsh-tui Bun launcher (zero manual Node.js install).
 *
 * Usage:
 *   bun scripts/bun-launcher.mjs [dsh-tui args...]
 *   bun run bun:tui -- [dsh-tui args...]
 *
 * This is deliberately a standalone bootstrap, not a replacement for the
 * repo's pnpm/node development workflow. It uses Bun to install the published
 * DSH + dsh-tui runtime into a private cache and downloads the portable
 * Node.js binary that upstream DSH itself still requires. The launcher never
 * installs or modifies a system Node.js; the runtime and profile live under
 * ~/.cache/dsh-tui-bun and ~/.dsh-tui-bun by default.
 *
 * Why Node at all: as of DSH 0.3.0-rc.5, official upstream DSH needs Node
 * internals that Bun does not provide (profile package-resolution hooks).
 * Bun is used for the launcher, installation and executable packaging; DSH
 * boots with the private portable Node runtime. See docs/bun.md.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

const TUI_PACKAGE = '@deepseek-harness-tui/dsh-tui'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const DSH_BASE_BUNDLE = '@deepseek-ai/dsh-base'

/** The DSH line this checkout is validated against (package peer range). */
export const DEFAULT_DSH_VERSION = '0.3.0-rc.5'
/** Node 24 LTS line accepted by DSH 0.3.0-rc.5's engines range. */
export const DEFAULT_NODE_VERSION = '24.22.3'
/** Matches package.json#packageManager; used by /plugin and some update paths. */
export const DEFAULT_PNPM_VERSION = '11.21.0'

/** Official first; the mirror is a fallback for networks where nodejs.org is slow. */
export const DEFAULT_NODE_MIRRORS = ['https://nodejs.org/dist', 'https://npmmirror.com/mirrors/node']
/** Official Node v24.22.3 checksums; keeps a mirror from being trusted on its own. */
const PINNED_NODE_SHA256 = {
  'node-v24.22.3-win-x64.zip': 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f',
  'node-v24.22.3-win-arm64.zip': 'b3cc74a295b39d4f273271e96f58c06dd2b35757ca12abec64c7d0598b434f14',
  'node-v24.22.3-linux-x64.tar.gz': '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
  'node-v24.22.3-linux-arm64.tar.gz': '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8',
  'node-v24.22.3-darwin-x64.tar.gz': '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7',
  'node-v24.22.3-darwin-arm64.tar.gz': 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd',
}
const NODE_ARCHES = new Set(['x64', 'arm64'])
const NODE_PLATFORMS = new Set(['win32', 'linux', 'darwin'])
const DSH_SESSION_ENV = /^DSH_(?:PROFILE|PROFILE_DIR|SESSION_ID|INSTALL_DIR|NODE_EXECUTABLE|WEB_URL|SHELL)$/i

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function safeName(value) {
  return String(value).replace(/[^0-9A-Za-z._-]+/gu, '-')
}

function log(message) {
  process.stderr.write(`[dsh-tui-bun] ${message}\n`)
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

function fileVersion(path) {
  try {
    return readJson(path)?.version
  } catch {
    return undefined
  }
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function supportedPlatform(platform = process.platform, arch = process.arch) {
  return NODE_PLATFORMS.has(platform) && NODE_ARCHES.has(arch)
}

/** Node's official archive name for this platform. */
export function nodeArchiveFor(version, platform = process.platform, arch = process.arch) {
  if (!supportedPlatform(platform, arch)) {
    throw new Error(`dsh-tui-bun: unsupported platform ${platform}-${arch} (supported: win32/linux/darwin on x64/arm64)`)
  }
  const stem = `node-v${version}-${platform === 'win32' ? 'win' : platform}-${arch}`
  return { stem, filename: `${stem}${platform === 'win32' ? '.zip' : '.tar.gz'}` }
}

/** All paths and versions derived from the environment. Exported for regression tests. */
export function resolveLayout(env = process.env, options = {}) {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const home = options.homeDir ?? homedir()
  const tuiVersion = options.tuiVersion ?? pkg.version
  const dshVersion = nonEmpty(env.DSH_TUI_BUN_DSH_VERSION) ?? DEFAULT_DSH_VERSION
  const nodeVersion = nonEmpty(env.DSH_TUI_BUN_NODE_VERSION) ?? DEFAULT_NODE_VERSION
  const pnpmVersion = nonEmpty(env.DSH_TUI_BUN_PNPM_VERSION) ?? DEFAULT_PNPM_VERSION
  const cacheBase = resolve(
    nonEmpty(env.DSH_TUI_BUN_CACHE) ?? join(env.XDG_CACHE_HOME ?? join(home, '.cache'), 'dsh-tui-bun'),
  )
  const dshHome = resolve(nonEmpty(env.DSH_TUI_BUN_HOME) ?? join(home, '.dsh-tui-bun'))
  const runtimeDir = join(cacheBase, 'runtime', `tui-${safeName(tuiVersion)}-dsh-${safeName(dshVersion)}-pnpm-${safeName(pnpmVersion)}`)
  const nodeDir = join(cacheBase, 'node', `${platform}-${arch}-v${safeName(nodeVersion)}`)
  const profileDir = join(dshHome, 'profiles', 'dsh-tui')
  const tuiRoot = join(runtimeDir, 'node_modules', '@deepseek-harness-tui', 'dsh-tui')
  return {
    platform,
    arch,
    home,
    cacheBase,
    dshHome,
    profileDir,
    tuiRoot,
    tuiEntry: join(tuiRoot, 'bin', 'dsh-tui.js'),
    tuiPatch: join(tuiRoot, 'cordis.patch.yml'),
    runtimeDir,
    runtimeBin: join(runtimeDir, 'bin'),
    dshEntry: join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
    pnpmEntry: join(runtimeDir, 'node_modules', 'pnpm', 'bin', 'pnpm.mjs'),
    nodeDir,
    nodeVersion,
    tuiVersion,
    dshVersion,
    pnpmVersion,
  }
}

function installedVersion(dir) {
  return fileVersion(join(dir, 'package.json'))
}

function runtimeReady(layout) {
  return (
    existsSync(layout.tuiEntry) &&
    existsSync(layout.tuiPatch) &&
    existsSync(layout.dshEntry) &&
    installedVersion(layout.tuiRoot) === layout.tuiVersion &&
    installedVersion(join(layout.runtimeDir, 'node_modules', '@deepseek-ai', 'dsh')) === layout.dshVersion &&
    installedVersion(join(layout.runtimeDir, 'node_modules', 'pnpm')) === layout.pnpmVersion
  )
}

function bunExecutable(env) {
  return nonEmpty(env.DSH_TUI_BUN_COMMAND) ?? process.execPath
}

function runBun(args, cwd, env) {
  const childEnv = {}
  for (const [key, value] of Object.entries({ ...env, BUN_BE_BUN: '1' })) {
    if (value !== undefined) childEnv[key] = value
  }
  const result = spawnSync(bunExecutable(env), args, { cwd, env: childEnv, stdio: 'inherit' })
  if (result.error) {
    throw new Error(`dsh-tui-bun: cannot start Bun (${bunExecutable(env)}): ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`dsh-tui-bun: Bun ${args[0]} failed with exit code ${result.status ?? 'unknown'}`)
  }
}

/** Install the published TUI + DSH runtime with Bun (no npm/pnpm/Node needed). */
export function ensureRuntime(layout, env = process.env) {
  if (runtimeReady(layout)) return
  log(`installing dsh-tui ${layout.tuiVersion} + DSH ${layout.dshVersion} with Bun (first run)…`)
  // This directory is owned by the cache; safe to rebuild after a partial install.
  rmSync(layout.runtimeDir, { recursive: true, force: true })
  mkdirSync(layout.runtimeDir, { recursive: true })
  writeFileSync(
    join(layout.runtimeDir, 'package.json'),
    `${JSON.stringify({
      name: 'dsh-tui-bun-runtime',
      private: true,
      dependencies: {
        [DSH_PACKAGE]: layout.dshVersion,
        [TUI_PACKAGE]: layout.tuiVersion,
        pnpm: layout.pnpmVersion,
      },
    }, null, 2)}\n`,
    'utf8',
  )
  const args = ['install', '--ignore-scripts', '--no-progress']
  const registry = nonEmpty(env.DSH_TUI_BUN_REGISTRY)
  if (registry !== undefined) args.push('--registry', registry)
  runBun(args, layout.runtimeDir, env)
  if (!runtimeReady(layout)) {
    throw new Error(`dsh-tui-bun: install finished without a usable runtime under ${layout.runtimeDir}`)
  }
}

export function findNodeExecutable(nodeDir, platform = process.platform) {
  const relative = platform === 'win32' ? 'node.exe' : join('bin', 'node')
  try {
    const entries = readdirSync(nodeDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const candidate = join(nodeDir, entry.name, relative)
      if (existsSync(candidate)) return candidate
    }
    const direct = join(nodeDir, relative)
    if (existsSync(direct)) return direct
  } catch {
    // Missing cache directory is the normal first-run state.
  }
  return undefined
}

function archiveSha256(archiveName, text) {
  for (const line of text.split(/\r?\n/gu)) {
    const columns = line.trim().split(/\s+/u)
    if (columns.length < 2) continue
    const name = columns[columns.length - 1].replace(/^\*/u, '')
    if (name === archiveName && /^[a-fA-F0-9]{64}$/u.test(columns[0])) return columns[0].toLowerCase()
  }
  return undefined
}

async function fetchWithRetry(url, { timeoutMs = 60_000, attempts = 2 } = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      lastError = error
      if (attempt < attempts) log(`download attempt ${attempt} failed (${error instanceof Error ? error.message : String(error)}); retrying…`)
    }
  }
  throw lastError
}

function extractArchive(archive, destination) {
  let tar = 'tar'
  if (process.platform === 'win32') {
    const bundled = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    if (existsSync(bundled)) tar = bundled
  }
  const result = spawnSync(tar, ['-xf', archive, '-C', destination], { stdio: 'inherit' })
  if (result.error) {
    throw new Error(`dsh-tui-bun: cannot run ${tar} to unpack Node.js: ${result.error.message}`)
  }
  if (result.status !== 0) throw new Error(`dsh-tui-bun: ${tar} exited with code ${result.status}`)
}

function nodeMirrors(env) {
  const explicit = nonEmpty(env.DSH_TUI_BUN_NODE_MIRROR)
  const mirrors = explicit === undefined ? DEFAULT_NODE_MIRRORS : [explicit]
  return mirrors.map(mirror => mirror.replace(/\/+$/u, ''))
}

/**
 * Ensure a private, portable Node.js runtime exists. The default Node version
 * has official SHA-256 checksums baked in, so a mirror cannot substitute the
 * archive; overridden versions fetch the mirror's SHASUMS256.txt. A mirror
 * that cannot provide a checksum is rejected instead of trusted.
 */
export async function ensureNode(layout, env = process.env) {
  const explicitNode = nonEmpty(env.DSH_TUI_BUN_NODE)
  if (explicitNode !== undefined) {
    const resolved = resolve(explicitNode)
    if (!existsSync(resolved)) throw new Error(`dsh-tui-bun: DSH_TUI_BUN_NODE does not exist: ${resolved}`)
    return resolved
  }
  const existing = findNodeExecutable(layout.nodeDir, layout.platform)
  if (existing !== undefined) return existing

  const artifact = nodeArchiveFor(layout.nodeVersion, layout.platform, layout.arch)
  log(`downloading private Node.js v${layout.nodeVersion} (${artifact.filename}, no system install)…`)
  rmSync(layout.nodeDir, { recursive: true, force: true })
  mkdirSync(layout.nodeDir, { recursive: true })
  const archive = join(layout.nodeDir, artifact.filename)

  let lastError
  for (const mirror of nodeMirrors(env)) {
    try {
      const sumsUrl = `${mirror}/v${layout.nodeVersion}/SHASUMS256.txt`
      const expected = PINNED_NODE_SHA256[artifact.filename]
        ?? archiveSha256(artifact.filename, (await fetchWithRetry(sumsUrl, { timeoutMs: 30_000, attempts: 2 })).toString('utf8'))
      if (expected === undefined) throw new Error(`no checksum for ${artifact.filename} in ${sumsUrl}`)

      if (existsSync(archive) && sha256(readFileSync(archive)) === expected) {
        log('using checksum-verified cached Node.js archive…')
      } else {
        log(`fetching ${mirror}/v${layout.nodeVersion}/${artifact.filename}…`)
        const bytes = await fetchWithRetry(`${mirror}/v${layout.nodeVersion}/${artifact.filename}`, { timeoutMs: 600_000, attempts: 2 })
        const actual = sha256(bytes)
        if (actual !== expected) throw new Error(`SHA-256 mismatch (expected ${expected}, got ${actual})`)
        writeFileSync(archive, bytes)
      }
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      log(`Node.js mirror failed (${mirror}): ${error instanceof Error ? error.message : String(error)}`)
      rmSync(archive, { force: true })
    }
  }
  if (lastError !== undefined) {
    throw new Error(
      `dsh-tui-bun: could not download a verified Node.js v${layout.nodeVersion} runtime. ` +
      `Set DSH_TUI_BUN_NODE_MIRROR to a Node.js dist mirror and retry. Cause: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    )
  }

  log('unpacking private Node.js runtime…')
  extractArchive(archive, layout.nodeDir)
  const nodeExe = findNodeExecutable(layout.nodeDir, layout.platform)
  if (nodeExe === undefined) throw new Error(`dsh-tui-bun: unpacked Node.js but found no executable under ${layout.nodeDir}`)
  return nodeExe
}

/** Add our two managed bundles while preserving user-added dependencies / bundles. */
export function buildProfileManifest(existing, tuiVersion) {
  const base = existing !== null && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}
  const dependencies = base.dependencies !== null && typeof base.dependencies === 'object' && !Array.isArray(base.dependencies)
    ? { ...base.dependencies }
    : {}
  dependencies[TUI_PACKAGE] = tuiVersion
  const dsh = base.dsh !== null && typeof base.dsh === 'object' && !Array.isArray(base.dsh) ? base.dsh : {}
  const profile = dsh.profile !== null && typeof dsh.profile === 'object' && !Array.isArray(dsh.profile) ? dsh.profile : {}
  const currentBundles = Array.isArray(profile.bundles) ? profile.bundles.filter(value => typeof value === 'string' && value !== '') : []
  const bundles = currentBundles.includes(DSH_BASE_BUNDLE) ? currentBundles : [DSH_BASE_BUNDLE, ...currentBundles]
  return {
    ...base,
    name: nonEmpty(base.name) ?? 'dsh-profile-dsh-tui-bun',
    private: true,
    dependencies,
    dsh: { ...dsh, profile: { ...profile, bundles } },
  }
}

function samePath(a, b) {
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

function ensureNodeModulesLink(layout) {
  const link = join(layout.profileDir, 'node_modules')
  const target = join(layout.runtimeDir, 'node_modules')
  try {
    const current = lstatSync(link)
    try {
      if (realpathSync(link) === realpathSync(target)) return
    } catch {
      // Broken link: remove and recreate below.
    }
    if (!current.isSymbolicLink()) {
      throw new Error(
        `dsh-tui-bun: ${link} is not a symlink managed by this launcher. Use a fresh DSH_TUI_BUN_HOME or move that directory aside.`,
      )
    }
    rmSync(link, { recursive: true, force: true })
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

/** Win32 .cmd content. Double %% so cmd.exe does not treat percent characters as variables. */
function cmdShim(nodeExe, entry) {
  return `@echo off\r\n"${nodeExe.replaceAll('%', '%%')}" "${entry.replaceAll('%', '%%')}" %*\r\n`
}

function posixShim(nodeExe, entry) {
  return `#!/bin/sh\nexec ${shellQuote(nodeExe)} ${shellQuote(entry)} "$@"\n`
}

/** Write PATH shims for dsh and pnpm so dsh-tui (and its doctor) finds our runtime. */
export function writeShims(layout, nodeExe) {
  mkdirSync(layout.runtimeBin, { recursive: true })
  const entries = [
    ['dsh', layout.dshEntry],
    ['pnpm', layout.pnpmEntry],
  ]
  for (const [name, entry] of entries) {
    if (!existsSync(entry)) throw new Error(`dsh-tui-bun: runtime is missing ${entry}`)
    const posix = join(layout.runtimeBin, name)
    const windows = join(layout.runtimeBin, `${name}.cmd`)
    writeFileSync(posix, posixShim(nodeExe, entry), 'utf8')
    try { chmodSync(posix, 0o755) } catch { /* Windows */ }
    writeFileSync(windows, cmdShim(nodeExe, entry), 'utf8')
  }
}

/**
 * Child environment: drop launch-session DSH_* variables inherited from an
 * embedding DSH process (DSH_PROFILE=desktop, DSH_SESSION_ID, ...), point
 * DSH_HOME at the managed home and prepend our runtime shims to PATH.
 */
export function buildChildEnv(env, layout, nodeExe, platform = process.platform) {
  const child = {}
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (DSH_SESSION_ENV.test(key)) continue
    if (key.toUpperCase() === 'DSH_HOME') continue
    child[key] = value
  }
  child.DSH_HOME = layout.dshHome
  const pathKey = Object.keys(child).find(key => key.toUpperCase() === 'PATH') ?? (platform === 'win32' ? 'Path' : 'PATH')
  const prefix = [layout.runtimeBin, dirname(nodeExe)].join(delimiter)
  child[pathKey] = child[pathKey] ? `${prefix}${delimiter}${child[pathKey]}` : prefix
  if (child.NODE_ENV === undefined) child.NODE_ENV = 'production'
  return child
}

/** Create or refresh the managed DSH profile (equivalent to a local plugin install). */
export function ensureProfile(layout) {
  mkdirSync(layout.profileDir, { recursive: true })
  const manifestFile = join(layout.profileDir, 'package.json')
  const manifest = buildProfileManifest(readJson(manifestFile), layout.tuiVersion)
  const next = `${JSON.stringify(manifest, null, 2)}\n`
  let previous
  try {
    previous = readFileSync(manifestFile, 'utf8')
  } catch {
    previous = undefined
  }
  if (previous !== next) writeFileSync(manifestFile, next, 'utf8')

  const patchFile = join(layout.profileDir, 'cordis.patch.yml')
  const source = readFileSync(layout.tuiPatch)
  let same = false
  try { same = readFileSync(patchFile).equals(source) } catch { /* missing */ }
  if (!same) copyFileSync(layout.tuiPatch, patchFile)

  ensureNodeModulesLink(layout)
}

/**
 * Start the installed dsh-tui launcher with the private Node runtime.
 * Returns its HTTP-like exit code; signal deaths are re-raised.
 */
export async function launch(layout, nodeExe, argv = process.argv.slice(2), env = process.env) {
  const childEnv = buildChildEnv(env, layout, nodeExe)
  const child = spawn(nodeExe, [layout.tuiEntry, ...argv], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: childEnv,
  })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      try { child.kill(signal) } catch { /* child already gone */ }
    })
  }
  return await new Promise(resolvePromise => {
    child.on('error', error => {
      log(`cannot start dsh-tui: ${error.message}`)
      resolvePromise(1)
    })
    child.on('exit', (code, signal) => {
      if (signal !== null) {
        // Mirror a signal death instead of reporting exit code 0.
        try { process.kill(process.pid, signal) } catch { resolvePromise(1) }
        return
      }
      resolvePromise(code ?? 1)
    })
  })
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  if (typeof process.versions.bun !== 'string') {
    console.error('dsh-tui-bun: run this launcher with Bun: bun scripts/bun-launcher.mjs')
    return 1
  }
  const layout = resolveLayout(env)
  if (!supportedPlatform(layout.platform, layout.arch)) {
    throw new Error(`dsh-tui-bun: unsupported platform ${layout.platform}-${layout.arch}`)
  }
  if (!runtimeReady(layout) || (nonEmpty(env.DSH_TUI_BUN_NODE) === undefined && findNodeExecutable(layout.nodeDir, layout.platform) === undefined)) {
    log('first run: Bun will install DSH + dsh-tui into its own cache and fetch a private portable Node.js (not installed system-wide).')
  }
  ensureRuntime(layout, env)
  const nodeExe = await ensureNode(layout, env)
  ensureProfile(layout)
  writeShims(layout, nodeExe)
  return await launch(layout, nodeExe, argv, env)
}

if (import.meta.main) {
  main()
    .then(code => {
      if (typeof code === 'number') process.exitCode = code
    })
    .catch(error => {
      console.error(`dsh-tui-bun: ${error instanceof Error ? error.message : String(error)}`)
      if (process.env.DSH_TUI_DEBUG) console.error(error)
      process.exitCode = 1
    })
}
