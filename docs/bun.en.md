# Bun launcher (no manual Node.js install)

[Documentation index](README.md) · [Install and quick start](getting-started.en.md) · [简体中文](bun.md)

`scripts/bun-launcher.mjs` is the zero-configuration entry point for Bun users. Run it from a fresh clone: there is no `bun install` step and no need to install Node.js, npm, or pnpm.

> **Scope**: this is a Bun-bootstrapped/packaged dsh-TUI, not a rewrite of upstream DSH onto Bun's JavaScriptCore. As of DSH 0.3.0-rc.2, upstream DSH's profile package resolution relies on Node internals (`internal/modules/esm/loader` and friends) that Bun does not provide. The launcher therefore uses Bun to install dependencies and build its executable, then starts DSH with a private portable Node runtime downloaded into its cache. **It never installs or modifies a system Node.js.**

## One-command start

Prerequisite: Bun 1.4+ (verified with Bun 1.5.0) and network access to an npm registry and a Node.js dist host.

```sh
# From the repository root; no bun install needed first
bun scripts/bun-launcher.mjs
# Equivalent entry
bun run bun:tui
# dsh-tui arguments are passed through unchanged, for example:
bun scripts/bun-launcher.mjs doctor
bun scripts/bun-launcher.mjs --help
```

The first run:

1. uses Bun to install `@deepseek-ai/dsh`, `@deepseek-harness-tui/dsh-tui`, and `pnpm` into a private cache;
2. downloads Node.js v24.22.3 from the Node.js dist host (or an explicitly configured mirror) and verifies its SHASUMS256 checksum before unpacking;
3. creates the managed DSH profile in a private home and writes DSH / pnpm PATH shims pointing at the private runtime;
4. starts dsh-tui with that portable Node. Later launches reuse the cache.

The first run downloads roughly 850 MB once unpacked. Sign in via `/auth` or `/provider`, or set `DEEPSEEK_API_KEY`.

### Mirrors for China

The npm registry defaults to Bun's own configuration; Node.js tries the official host first and falls back to npmmirror. You can also choose explicitly (PowerShell):

```powershell
$env:DSH_TUI_BUN_REGISTRY = 'https://registry.npmmirror.com'
$env:DSH_TUI_BUN_NODE_MIRROR = 'https://npmmirror.com/mirrors/node'
bun scripts/bun-launcher.mjs
```

In a POSIX shell use `export DSH_TUI_BUN_REGISTRY=...` / `export DSH_TUI_BUN_NODE_MIRROR=...`.

## Single-file executable (Windows path with no Bun or Node required)

```sh
bun run bun:bundle
# Windows output: dist-bun/dsh-tui.exe
# Other hosts:    dist-bun/dsh-tui
# Cross-target example: bun scripts/make-bun-bundle.mjs --target bun-linux-x64 --outfile dist-bun/dsh-tui-linux-x64
```

The output is a **Bun single-file executable**: the Bun runtime is embedded and it keeps the same first-run bootstrap, so neither Bun nor Node needs to be installed on the target machine. It still needs to download the runtime described above on its first run unless the cache already exists. Artifacts are platform-specific and do not include other targets' runtimes. Generated files in `dist-bun/` are not committed.

On Windows:

```powershell
.\dist-bun\dsh-tui.exe
.\dist-bun\dsh-tui.exe doctor
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DSH_TUI_BUN_CACHE` | `~/.cache/dsh-tui-bun` (or `$XDG_CACHE_HOME/dsh-tui-bun`) | Runtime and portable Node cache |
| `DSH_TUI_BUN_HOME` | `~/.dsh-tui-bun` | Managed `DSH_HOME` (profile + credentials; separate from `~/.dsh`) |
| `DSH_TUI_BUN_REGISTRY` | Bun's registry | Passed to `bun install --registry` |
| `DSH_TUI_BUN_NODE_MIRROR` | Official host, then npmmirror fallback | Node.js dist mirror root (e.g. `https://npmmirror.com/mirrors/node`) |
| `DSH_TUI_BUN_NODE` | unset (auto download) | Existing Node executable to use; development/troubleshooting only |
| `DSH_TUI_BUN_DSH_VERSION` | `0.3.0-rc.2` | Override the DSH version (gets its own cache) |
| `DSH_TUI_BUN_NODE_VERSION` | `24.22.3` | Override the portable Node version (checksum pins currently cover 24.22.3) |

`dsh-tui-bun` uses an isolated DSH home by default, so it neither reads nor modifies your `~/.dsh` sessions and login. Copy the relevant directories if you want to migrate, or point `DSH_TUI_BUN_HOME` at your own DSH home (its `profiles/dsh-tui/node_modules` must be a link or absent).

## Cleanup

After closing the TUI, remove `~/.cache/dsh-tui-bun` and `~/.dsh-tui-bun`. Neither system PATH nor system Node.js was changed. UI preferences (language, theme, etc.) remain shared in `~/.dsh-tui`.

## Known limits

- **x64 CPU requirement**: official Bun x64 builds require SSE4.2 (Intel Nehalem / AMD Bulldozer or newer). Older CPUs such as Core 2 Duo fail when starting Bun with `missing SSE4.2 support`; use another machine or evaluate a community SSE2 rebuild (unsupported by Bun). A single-file artifact inherits the instruction-set floor of the Bun used to build it; a local artifact built with a community SSE2 Bun can run on such older CPUs.
- **Not a pure-Bun runtime**: see the scope note above. Removing Node entirely needs upstream DSH to gain Bun-compatible profile resolution, which is outside a launcher.
- **Updates**: the managed runtime is versioned by directory; rerunning the launcher after changing the dsh-TUI or DSH version creates a new cache. The built-in `/update` global reinstall flow is not validated for this managed layout; update the checkout/version and relaunch instead.
- **First run needs network**: the single-file executable embeds the launcher only, not the 800+ MB installed runtime.
