# Attribution / 来源与署名

本仓库是 [ccch1mneyyy/dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI) 的**社区衍生快照**，不是原作者发布或背书的官方仓库。

## 上游项目 / Upstream

- **Repository**: [ccch1mneyyy/dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)
- **Snapshot commit**: [`e6502f69d8f4fcccd2775c00c8f7ad07b76313e8`](https://github.com/ccch1mneyyy/dsh-TUI/commit/e6502f69d8f4fcccd2775c00c8f7ad07b76313e8) (`main`, 2026-12-25)
- **Version**: `0.21.4`
- **Author / copyright**: chimney ([`ccch1mneyyy`](https://github.com/ccch1mneyyy)) and dsh-TUI contributors
- **License**: [MIT](LICENSE) — `Copyright (c) 2026, chimney (ccch1mneyyy)`

原项目的源码、文档、素材、贡献者成果均按原 MIT 许可证保留；本仓库只是在其上追加了 Bun 相关启动/打包支持。请把上游 bug 和功能反馈提到 [原仓库 Issues](https://github.com/ccch1mneyyy/dsh-TUI/issues)。

## 本仓库新增 / Changed in this snapshot

- `scripts/bun-launcher.mjs` — Bun 引导启动器：用 Bun 安装运行时，校验并下载私有便携 Node，创建托管 profile，再启动 dsh-tui。
- `scripts/make-bun-bundle.mjs` — `bun build --compile` 单文件构建脚本。
- `scripts/verify-bun-launcher.mjs` — 7 项离线回归脚本。
- `docs/bun.md` / `docs/bun.en.md` — Bun 启动器文档（中/英）。
- `README.md` / `README_ZH.md` / `docs/README.md` — 更新入口与文档索引。
- `package.json` — 增加 `bun:tui`、`bun:bundle`、`verify:bun-launcher` 三个脚本。
- `.gitignore` — 忽略 `dist-bun/`。

未改动 dsh-TUI 的核心 TypeScript 源码（`src/`）、`bin/`、`cli/`、`presets/` 或上游运行逻辑。

## 子模块 / Vendored

- [`T-Auto/dsh-std`](https://github.com/T-Auto/dsh-std) — 上游 `.gitmodules` 声明的子模块，固定提交 `614dfa1ac168db79fcf4577cf0ebb34e2e3b944b`。为使该公开快照可以直接构建，`vendor/dsh-std/` 下按该提交的内容以普通文件形式随快照包含；其自身许可证与版权见该目录的 `LICENSE` / `AGENTS.md`。
- 其余 `vendor/`（如 `mathjax-tex-svg`）、`assets/`、`presets/` 等沿用上游快照中的来源与许可证。

## 运行期下载的第三方组件 / Runtime downloads

Bun 启动器首次运行时会从官方 npm registry（或用户指定的镜像）安装并启动这些独立发布的包，它们没有被重新授权，各自保留原始许可证：

- [`@deepseek-ai/dsh`](https://www.npmjs.com/package/@deepseek-ai/dsh) `0.3.0-rc.5`（DeepSeek Harness，上游依赖）
- [`@deepseek-harness-tui/dsh-tui`](https://www.npmjs.com/package/@deepseek-harness-tui/dsh-tui) `0.21.4`
- `pnpm` `11.21.0`
- [Node.js](https://nodejs.org/) `24.22.3`（MIT；由 SHASUMS256 校验后下载到私有缓存，不随本仓库分发）

## Bun 构建的署名

为避免依赖 Node，同时兼容本机缺少 SSE4.2 的 Core 2 Duo 处理器，本机生成的 Windows 单文件产物使用社区 SSE2 构建 [NoSIGILL/bun-nosigill v1.5.0-nosigill.2](https://github.com/NoSIGILL/bun-nosigill/releases/tag/bun-v1.5.0-nosigill.2) 编译；正式 Bun 请见 [oven-sh/bun](https://github.com/oven-sh/bun)。该社区 Bun 二进制本身不在本仓库源码中；用官方 Bun 运行源码或重新 `bun run bun:bundle` 不需要它。

## License

本仓库继续采用上游的 [MIT License](LICENSE)。新增的 Bun 脚本与文档同样以 MIT 许可发布。若你是原作者并希望调整署名、移除本快照或改名，请通过仓库 Issues 联系维护者。
