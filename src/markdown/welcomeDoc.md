# mdloader — Typora 风格 GitHub Markdown 实时编辑器

欢迎使用 **mdloader**！这是一个基于 **Rust + Tauri v2** 构建的桌面端 Markdown 编辑器，保留 Typora 标志性的**单栏实时所见即所得（WYSIWYG）**体验，同时完整采用 **GitHub Light / GitHub Dark** 样式系统。

> [!TIP]
> 试试点击右上角的太阳/月亮图标切换 **GitHub 浅色 / 深色** 主题，或按 `Ctrl+/` 一键切换到 **源代码模式**！

## 1. 所见即所得实时渲染

像在 Typora 中一样直接输入 Markdown 语法即可瞬间转换：

- 输入 `# ` 至 `###### ` 创建一级到六级标题
- 输入 `**粗体**`、`*斜体*`、`~~删除线~~`、`` `行内代码` `` 或 `[链接](https://github.com)`
- 输入 `- [ ] ` 创建交互式任务列表：
  - [x] GitHub Light & GitHub Dark 原生 CSS 渲染
  - [x] Typora 实时块级/行内语法转换与大纲导航
  - [ ] 按 `Ctrl+Shift+L` 打开左侧文件夹目录树开始写作

## 2. GitHub 提示框（Alerts）

> [!NOTE]
> 这是一个 GitHub `NOTE` 提示框，鼠标悬停在标题栏上可以直接切换提示框类型。

> [!IMPORTANT]
> 支持 `NOTE`、`TIP`、`IMPORTANT`、`WARNING` 和 `CAUTION` 五种官方 GitHub Alerts 样式。

## 3. 代码语法高亮与 Mermaid 流程图

```rust
#[tauri::command]
fn greet_typora_style(theme: &str) -> String {
    format!("Hello from Rust + WebView2 in GitHub {theme} theme!")
}
```

```mermaid
flowchart LR
    A[输入 Markdown 语法] --> B{TipTap / ProseMirror 实时解析}
    B -->|普通段落/标题| C[GitHub CSS 实时渲染]
    B -->|数学公式| D[KaTeX 实时排版]
    B -->|Mermaid 代码块| E[动态 SVG 流程图]
```

## 4. LaTeX 数学公式与对齐表格

行内公式示例：质能方程 $E = mc^2$，点击公式即可修改源码。

$$
\int_{-\infty}^{\infty} e^{-x^2} \, dx = \sqrt{\pi}
$$

| 功能模块 | 快捷键 | 渲染引擎 |
| :--- | :---: | ---: |
| 源代码模式切换 | `Ctrl+/` | CodeMirror 6 |
| 侧边栏（大纲/文件） | `Ctrl+Shift+L` | React + Rust Watcher |
| 导出独立 HTML | `Ctrl+Shift+E` | GitHub CSS 内嵌打包 |
| 打印 / 导出 PDF | `Ctrl+P` | WebView2 原生分页打印 |
