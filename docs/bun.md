# Bun 启动器（无需自行安装 Node.js）

[文档索引](README.md) · [安装与快速开始](getting-started.md) · [English](bun.en.md)

`scripts/bun-launcher.mjs` 是给 Bun 用户的免配置启动路径：在仓库根目录克隆后直接运行，不需要先 `bun install`，也不用安装 Node.js、npm 或 pnpm。

> **边界说明**：这是“用 Bun 引导并打包 dsh-TUI”，不是把上游 DSH 改写成 Bun 原生应用。截至 DSH 0.3.0-rc.2，官方 DSH 的 profile 包解析依赖 Node 内部 loader（`internal/modules/esm/loader` 等），Bun 尚不能直接承载；因此启动器用 Bun 安装依赖、运行构建，再用下载到私有缓存的便携 Node 启动 DSH。**它不会安装或修改系统 Node.js。**

## 一键启动

前置条件：已安装 Bun 1.4+（在 Bun 1.5.0 上验证）、能访问 npm registry 与 Node.js 下载站。

```sh
# 在仓库根目录；无需先 bun install
bun scripts/bun-launcher.mjs
# 等价入口
bun run bun:tui
# 参数原样传给 dsh-tui，例如：
bun scripts/bun-launcher.mjs doctor
bun scripts/bun-launcher.mjs --help
```

首次运行会：

1. 用 Bun 在私有缓存安装 `@deepseek-ai/dsh`、`@deepseek-harness-tui/dsh-tui` 和 `pnpm`；
2. 从 Node.js 官方分发源下载 Node.js v24.22.3（或用明确配置的镜像），按 SHASUMS256 校验后再解压；
3. 在托管目录生成 DSH profile（`dsh-tui`），并把 DSH 与 pnpm 的 PATH shim 指向私有运行时；
4. 用这份便携 Node 启动 dsh-tui。之后的启动直接复用缓存。

这一步会下载约 850 MB（解开后的缓存大小）；启动后按提示用 `/auth` 或 `/provider` 登录，或设置 `DEEPSEEK_API_KEY`。

### 中国网络 / 镜像

默认 registry 走 Bun 自己的配置；Node.js 先试官方站，再回退 npmmirror。也可显式指定（PowerShell）：

```powershell
$env:DSH_TUI_BUN_REGISTRY = 'https://registry.npmmirror.com'
$env:DSH_TUI_BUN_NODE_MIRROR = 'https://npmmirror.com/mirrors/node'
bun scripts/bun-launcher.mjs
```

POSIX shell 用 `export DSH_TUI_BUN_REGISTRY=...` / `export DSH_TUI_BUN_NODE_MIRROR=...`。

## 打成单文件（Windows 无需 Bun / Node 的双击路径）

```sh
bun run bun:bundle
# Windows 产物：dist-bun/dsh-tui.exe
# 其他平台：dist-bun/dsh-tui
# 也可跨平台指定目标：bun scripts/make-bun-bundle.mjs --target bun-linux-x64 --outfile dist-bun/dsh-tui-linux-x64
```

产物是 **Bun 单文件可执行程序**：内嵌 Bun 运行时，保留同一套首次启动自举逻辑，因此拿到 exe 后既不用装 Bun 也不用装 Node（首次运行仍要联网准备第 1 节所说的私有运行时，除非缓存已存在）。产物平台与构建平台/目标一致，不包含其它平台的费时运行时。生成的 `dist-bun/` 不提交仓库。

Windows 上可直接运行：

```powershell
.\dist-bun\dsh-tui.exe
.\dist-bun\dsh-tui.exe doctor
```

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DSH_TUI_BUN_CACHE` | `~/.cache/dsh-tui-bun`（或 `$XDG_CACHE_HOME/dsh-tui-bun`） | 运行时、便携 Node 的缓存目录 |
| `DSH_TUI_BUN_HOME` | `~/.dsh-tui-bun` | 托管的 `DSH_HOME`（profile 与凭据都在这里，和 `~/.dsh` 隔离） |
| `DSH_TUI_BUN_REGISTRY` | Bun 默认 registry | 传给 `bun install --registry` |
| `DSH_TUI_BUN_NODE_MIRROR` | 官方站，失败后回退 npmmirror | Node.js dist 镜像根地址（如 `https://npmmirror.com/mirrors/node`） |
| `DSH_TUI_BUN_NODE` | 未设置（自动下载） | 指定已有 Node 可执行文件；仅供开发/排障，不走自动下载 |
| `DSH_TUI_BUN_DSH_VERSION` | `0.3.0-rc.2` | 覆盖 DSH 版本；会得到另一套缓存 |
| `DSH_TUI_BUN_NODE_VERSION` | `24.22.3` | 覆盖便携 Node 版本（当前内置校验表只覆盖 24.22.3） |

`dsh-tui-bun` 默认使用独立的 DSH home，所以不会读你 `~/.dsh` 里的会话/登录，也不会破坏它。要迁移就复制对应目录，或将 `DSH_TUI_BUN_HOME` 指向你自己的 DSH home（该 home 的 `profiles/dsh-tui/node_modules` 必须是链接或不存在）。

## 清理

关闭 TUI 后删除 `~/.cache/dsh-tui-bun` 与 `~/.dsh-tui-bun` 即可；系统 PATH 和系统 Node.js 均未被改动。UI 偏好（如语言、主题）仍位于 `~/.dsh-tui`，与普通安装共用。

## 已知限制

- **x64 CPU 要求**：官方 Bun 的 x64 构建要求 SSE4.2（Intel Nehalem / AMD Bulldozer 以上）。Core 2 Duo 等老 CPU 会在启动 Bun 时直接报 `missing SSE4.2 support`；此时只能换机器，或自行评估使用社区 SSE2 重编版 Bun（非官方支持），单文件产物也会随构建所用 Bun 的指令集下限而定。本仓库的本地产物若用社区 SSE2 版 Bun 构建，可以在老 CPU 上运行。
- **不是纯 Bun 运行时**：见上方边界说明。想要彻底摆脱 Node 需要先在上游 DSH 实现 Bun 兼容的 profile 解析，超出启动器范围。
- **自动更新**：托管运行时按版本分目录，升级 dsh-TUI 或 DSH 版本后重新运行启动器会建立新缓存；内置 `/update` 的全局重装流程没有针对此托管布局做验证，建议通过更新源码/版本后重新启动。
- **首次运行需联网**：单文件 exe 只内嵌启动器，不会内嵌 800+MB 的依赖运行时。
