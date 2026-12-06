# mdloader

[![GitHub Release](https://img.shields.io/github/v/release/gchigoo/mdloader?label=Release)](https://github.com/gchigoo/mdloader/releases/latest)

一款仿照 Typora 样式与交互习惯的 Windows 桌面端实时渲染 Markdown 编辑器，基于 **Rust + Tauri v2** 与 **TipTap v3 / CodeMirror 6** 构建，界面与排版采用原汁原味的 **GitHub Light / GitHub Dark** 主题。

## 核心特性

- **Typora 风格实时渲染**：所见即所得排版（标题、列表、任务列表、表格悬浮工具栏、GitHub Alerts、KaTeX 数学公式、Mermaid 流程图），并支持一键切换源码模式（`Ctrl+/`）。
- **高性能 Rust 引擎**：
  - 使用 `comrak` 将 Markdown 解析为 ProseMirror AST（1 MB 文档约 29 ms），支持块级无损往返保存——未编辑的块按原文件字节原样写回，仅重新格式化修改过的块，完整保留 YAML Front Matter、脚注、转义字符与链接引用定义。
  - 原生保留原文件编码（UTF-8 / UTF-16LE / UTF-16BE / GBK）、BOM 与换行符（CRLF / LF），采用临时文件原子写入，支持外部修改检测、自动重载与移入系统回收站。
  - 遵循 `.gitignore` 的并行目录树扫描、防抖文件监听，以及可取消的并行文件夹全文搜索（`Ctrl+Shift+F`）。
- **多格式导出**：
  - **GitHub HTML 导出**（`Ctrl+Shift+E`）：自动内嵌 GitHub/代码高亮样式、KaTeX `.woff2` 字体及本地图片，生成完全离线可读的单文件 HTML。
  - **原生 PDF 导出**（`Ctrl+Shift+P`）与 **系统打印**（`Ctrl+P`）：基于 Windows WebView2 `PrintToPdf`（无日期、无应用名页眉页脚），深色模式下自动切换为浅色纸张排版后恢复。
- **桌面体验**：支持单实例运行与参数唤醒、Windows `.md` / `.markdown` / `.mdown` / `.mkd` 文件关联及文件/文件夹拖拽打开。

## 下载与安装

前往 **[GitHub Releases](https://github.com/gchigoo/mdloader/releases/latest)** 下载适用于 Windows 10/11（64 位）的最新版本：

| 安装包类型 | 文件名格式 | 说明 |
| :--- | :--- | :--- |
| **NSIS 安装包（推荐）** | `mdloader_<版本>_x64-setup.exe` | 支持安装向导、桌面/开始菜单快捷方式及 `.md` / `.markdown` / `.mdown` / `.mkd` 文件关联 |
| **MSI 安装包** | `mdloader_<版本>_x64_en-US.msi` | 标准 Windows Installer 安装包，适合系统级或企业部署 |
| **免安装便携版** | `mdloader_<版本>_x64_portable.exe` | 独立单文件可执行程序，下载后双击即可运行 |

## 开发与构建

### 环境要求

- Node.js 20+
- Rust (`stable-x86_64-pc-windows-msvc`) 与 Visual Studio C++ Build Tools
- Windows 10/11（WebView2 Runtime）

### 常用命令

```bash
# 安装前端依赖
npm install

# 启动开发环境
npm run tauri dev

# 运行测试与类型检查
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# 构建 Release 可执行文件与 Windows 安装包 (.exe / .msi)
npx tauri build
```

### 自动发布 Release

仓库已配置 GitHub Actions 自动发版工作流（`.github/workflows/release.yml`）。同步更新 `package.json`、`src-tauri/tauri.conf.json` 与 `src-tauri/Cargo.toml` 中的版本号并提交后，推送 `v*` 标签即可自动运行测试、构建安装包与便携版并发布到 GitHub Releases：

```bash
git tag -a v0.2.0 -m "Release v0.2.0"
git push origin main --tags
```
