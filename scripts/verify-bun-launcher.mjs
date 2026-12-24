#!/usr/bin/env bun
/**
 * Focused regression for the Bun bootstrap launcher (scripts/bun-launcher.mjs).
 *
 * Run: bun scripts/verify-bun-launcher.mjs
 * No network, no DSH boot, no global install: profile/child-env helpers run in
 * a throwaway temp directory. The real end-to-end launcher is exercised by
 * running it manually (see docs/bun.md).
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import {
  buildChildEnv,
  buildProfileManifest,
  ensureProfile,
  findNodeExecutable,
  nodeArchiveFor,
  resolveLayout,
  supportedPlatform,
  writeShims,
} from './bun-launcher.mjs'

let passed = 0
function check(name, fn) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

console.log('verify-bun-launcher')

check('platform/archive mapping covers supported targets', () => {
  assert.equal(nodeArchiveFor('24.22.3', 'win32', 'x64').filename, 'node-v24.22.3-win-x64.zip')
  assert.equal(nodeArchiveFor('24.22.3', 'linux', 'arm64').filename, 'node-v24.22.3-linux-arm64.tar.gz')
  assert.equal(nodeArchiveFor('24.22.3', 'darwin', 'x64').filename, 'node-v24.22.3-darwin-x64.tar.gz')
  assert.equal(supportedPlatform('win32', 'x64'), true)
  assert.equal(supportedPlatform('aix', 'ppc64'), false)
  assert.throws(() => nodeArchiveFor('24.22.3', 'aix', 'ppc64'), /unsupported platform/)
})

check('layout honours cache/home overrides and sanitizes versions', () => {
  const layout = resolveLayout({
    DSH_TUI_BUN_CACHE: '/tmp/cache-root',
    DSH_TUI_BUN_HOME: '/tmp/home-root',
    DSH_TUI_BUN_DSH_VERSION: '0.3.0-rc.2',
  }, { platform: process.platform, arch: process.arch, homeDir: '/home/tester', tuiVersion: '0.21.3' })
  assert.ok(layout.dshHome.endsWith('home-root'))
  assert.equal(layout.profileDir, join(layout.dshHome, 'profiles', 'dsh-tui'))
  assert.equal(layout.nodeVersion, '24.22.3')
  assert.match(layout.runtimeDir, /0\.21\.3/)
  assert.equal(layout.tuiEntry, join(layout.tuiRoot, 'bin', 'dsh-tui.js'))
  assert.equal(layout.nodeDir.includes('v24.22.3'), true)
})

check('profile manifest preserves user plugins and keeps dsh-base first', () => {
  const fresh = buildProfileManifest(undefined, '0.21.3')
  assert.deepEqual(fresh.dependencies, { '@deepseek-harness-tui/dsh-tui': '0.21.3' })
  assert.deepEqual(fresh.dsh.profile.bundles, ['@deepseek-ai/dsh-base'])

  const existing = {
    name: 'my-profile',
    dependencies: { '@deepseek-harness-tui/dsh-tui': '0.20.0', 'my-plugin': '1.0.0' },
    dsh: { profile: { bundles: ['my-bundle', '@deepseek-ai/dsh-base'] } },
  }
  const next = buildProfileManifest(existing, '0.21.3')
  assert.equal(next.name, 'my-profile')
  assert.equal(next.dependencies['@deepseek-harness-tui/dsh-tui'], '0.21.3')
  assert.equal(next.dependencies['my-plugin'], '1.0.0')
  assert.deepEqual(next.dsh.profile.bundles, ['my-bundle', '@deepseek-ai/dsh-base'])

  const prefixed = buildProfileManifest({ dsh: { profile: { bundles: ['my-bundle'] } } }, '0.21.3')
  assert.deepEqual(prefixed.dsh.profile.bundles, ['@deepseek-ai/dsh-base', 'my-bundle'])
})

check('child env removes embedding DSH session vars, keeps user config and prepends PATH', () => {
  const layout = resolveLayout({ DSH_TUI_BUN_CACHE: join('cache'), DSH_TUI_BUN_HOME: join('managed-home') }, { platform: process.platform, arch: process.arch, homeDir: 'tester' })
  const pathKey = process.platform === 'win32' ? 'Path' : 'PATH'
  const nodeExe = join(layout.nodeDir, process.platform === 'win32' ? 'node.exe' : 'bin/node')
  const env = {
    [pathKey]: join('Windows', 'System32'),
    DSH_HOME: 'C:\\Users\\tester\\.dsh',
    DSH_PROFILE: 'desktop',
    DSH_PROFILE_DIR: 'C:\\Users\\tester\\.dsh\\profiles\\desktop',
    DSH_SESSION_ID: 'session-1',
    DSH_INSTALL_DIR: 'C:\\apps\\DeepSeek Harness',
    DSH_NODE_EXECUTABLE: 'C:\\apps\\DeepSeek Harness\\DeepSeek Harness.exe',
    DSH_WEB_URL: 'http://127.0.0.1:1',
    DSH_SHELL: '1',
    DSH_TUI_DEBUG: '1',
    DEEPSEEK_API_KEY: 'keep-me',
  }
  const child = buildChildEnv(env, layout, nodeExe, process.platform)
  assert.equal(child.DSH_HOME, layout.dshHome)
  for (const key of ['DSH_PROFILE', 'DSH_PROFILE_DIR', 'DSH_SESSION_ID', 'DSH_INSTALL_DIR', 'DSH_NODE_EXECUTABLE', 'DSH_WEB_URL', 'DSH_SHELL']) {
    assert.equal(child[key], undefined, key)
  }
  assert.equal(child.DSH_TUI_DEBUG, '1')
  assert.equal(child.DEEPSEEK_API_KEY, 'keep-me')
  assert.equal(child.NODE_ENV, 'production')
  assert.ok(child[pathKey].startsWith([layout.runtimeBin, dirname(nodeExe)].join(delimiter) + delimiter))
})

check('ensureProfile creates manifest, patch and node_modules link, then is idempotent', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tui-bun-profile-'))
  try {
    const layout = resolveLayout({ DSH_TUI_BUN_CACHE: join(root, 'cache'), DSH_TUI_BUN_HOME: join(root, 'home') }, { platform: process.platform, arch: process.arch, homeDir: join(root, 'user'), tuiVersion: '9.9.9' })
    mkdirSync(layout.tuiRoot, { recursive: true })
    mkdirSync(join(layout.runtimeDir, 'node_modules', 'marker'), { recursive: true })
    writeFileSync(layout.tuiPatch, 'patched: true\n')
    ensureProfile(layout)
    assert.equal(JSON.parse(readFileSync(join(layout.profileDir, 'package.json'), 'utf8')).dependencies['@deepseek-harness-tui/dsh-tui'], '9.9.9')
    assert.equal(readFileSync(join(layout.profileDir, 'cordis.patch.yml'), 'utf8'), 'patched: true\n')
    assert.equal(realpathSync(join(layout.profileDir, 'node_modules')), realpathSync(join(layout.runtimeDir, 'node_modules')))
    ensureProfile(layout)

    // A user-installed plugin dependency survives the next launcher run.
    const manifestFile = join(layout.profileDir, 'package.json')
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
    manifest.dependencies['my-plugin'] = '1.0.0'
    writeFileSync(manifestFile, JSON.stringify(manifest))
    ensureProfile(layout)
    assert.equal(JSON.parse(readFileSync(manifestFile, 'utf8')).dependencies['my-plugin'], '1.0.0')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('shims point at the private runtime and include both cmd and sh forms', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tui-bun-shims-'))
  try {
    const layout = resolveLayout({ DSH_TUI_BUN_CACHE: join(root, 'cache'), DSH_TUI_BUN_HOME: join(root, 'home') }, { platform: process.platform, arch: process.arch, homeDir: join(root, 'user') })
    mkdirSync(layout.runtimeBin, { recursive: true })
    mkdirSync(join(layout.runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true })
    mkdirSync(join(layout.runtimeDir, 'node_modules', 'pnpm', 'bin'), { recursive: true })
    writeFileSync(layout.dshEntry, '')
    writeFileSync(layout.pnpmEntry, '')
    const nodeExe = join(root, 'node.exe')
    writeFileSync(nodeExe, '')
    writeShims(layout, nodeExe)
    assert.ok(readFileSync(join(layout.runtimeBin, 'dsh.cmd'), 'utf8').includes(layout.dshEntry))
    assert.ok(readFileSync(join(layout.runtimeBin, 'pnpm.cmd'), 'utf8').includes(layout.pnpmEntry))
    assert.ok(statSync(join(layout.runtimeBin, 'dsh')).isFile())
    assert.match(readFileSync(join(layout.runtimeBin, 'dsh'), 'utf8'), /^#!\/bin\/sh/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

check('findNodeExecutable handles archive top-directory layouts', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tui-bun-node-layout-'))
  try {
    mkdirSync(join(root, 'node-v24.22.3-win-x64'), { recursive: true })
    writeFileSync(join(root, 'node-v24.22.3-win-x64', 'node.exe'), '')
    assert.equal(findNodeExecutable(root, 'win32'), join(root, 'node-v24.22.3-win-x64', 'node.exe'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

console.log(`\nverify-bun-launcher: ${passed} checks passed`)
