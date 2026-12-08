<div align="center">

# Vocabulary Board（指示词看板）

面向桌面端的纯本地提示词管理看板：一键复制、`{{变量}}` 模板填空、分类与多标签管理，以及真正加密落盘的独立私密空间。

[![CI](https://img.shields.io/github/actions/workflow/status/Vortex745/vocabulary-board/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/Vortex745/vocabulary-board/actions/workflows/ci.yml)
![Wails v3](https://img.shields.io/badge/Wails-v3.1-DF0000?style=flat-square&logo=go&logoColor=white)
![Go](https://img.shields.io/badge/Go-1.26+-00ADD8?style=flat-square&logo=go&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![SQLite](https://img.shields.io/badge/SQLite-Local--First-003B57?style=flat-square&logo=sqlite&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-Monorepo-FBF0DF?style=flat-square&logo=bun&logoColor=black)
![UI](https://img.shields.io/badge/UI-beUI%20%2B%20Tailwind%20v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Vault](https://img.shields.io/badge/Vault-Argon2id%20%2B%20AES--256--GCM-16A34A?style=flat-square&logo=letsencrypt&logoColor=white)

</div>

---

## 核心特性

- **高频复制 & 变量填空**：卡片一键/双击复制；若正文包含 `{{变量名}}` 自动弹出轻量填参框（同时支持直接复制原文），并记录复制次数。
- **清晰分类与防误删**：左侧单级分类 + 多标签（Tags）+ 全部 / 收藏 / 回收站快捷视图；删除先进回收站，删分类自动归入「未分类」。
- **抽屉式写入与修改**：单击卡片或新建时从右侧滑出抽屉查看全文并直接编辑，不打断左侧看板上下文。
- **独立私密空间（Vault）**：首次使用不强制设密，按需开启；使用 **Argon2id + AES-256-GCM 信封加密**落盘至本地 SQLite，结合**进程级随机秘钥 JWT** 控制解锁态，进程运行期内（含缩入托盘）只需输一次密码。
- **纯本地桌面体验**：基于 **Wails v3 + 纯 Go SQLite（零 CGO）**，支持系统托盘常驻、自定义全局快捷键呼出与深浅色主题切换。

## 仓库结构

```text
vocabulary-board/
├── apps/
│   ├── web/                # React 19 + Vite + Tailwind CSS v4 + beUI 界面
│   └── desktop/            # Wails v3.1 + Go + SQLite 桌面壳与本地后端
├── packages/
│   ├── core/               # 共享领域类型与 {{变量}} 模板解析引擎
│   └── ui/                 # 共享 UI 包（已预配置 @beui shadcn registry）
├── .github/workflows/ci.yml
├── bun.lock / bunfig.toml
├── package.json
├── tsconfig.base.json
└── turbo.json
```

## 快速开始

### 环境要求
- [Bun](https://bun.sh/) `1.4+`
- [Go](https://go.dev/) `1.26+`
- [Wails v3 CLI](https://v3.wails.io/)（运行桌面热重载时需要：`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`）

### 常用命令

```bash
# 安装工作区依赖
bun install

# 启动前端开发预览
bun run dev:web

# 运行全量检查（前端 Oxlint + 后端 go vet & staticcheck）
bun run lint

# 类型检查与测试
bun run typecheck
bun run test

# 构建前端并编译 Wails v3 桌面端可执行文件
bun run build
```

## 添加 beUI 组件

`packages/ui/components.json` 已预配置 `@beui` registry（[beui.dev](https://beui.dev/components/motion)）：

```bash
cd packages/ui
bunx shadcn@latest add @beui/animated-toast-stack
```

## 开发进度

- [x] **Phase 0**：Monorepo 骨架、Wails v3 + SQLite 底座、前后端 Lint/测试与 CI
- [ ] **Phase 1**：SQLite 数据仓储与普通区核心 CRUD Service
- [ ] **Phase 2**：私密空间信封加密、JWT 鉴权与跨区双向迁移
- [ ] **Phase 3**：React + beUI 看板主界面、抽屉编辑与模板变量复制体验
- [ ] **Phase 4**：Wails v3 托盘常驻、全局快捷键、剪贴板与 Windows 打包验收
