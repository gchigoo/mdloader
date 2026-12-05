import React, { useEffect, useRef, useState } from 'react';
import {
  Code2,
  Moon,
  PanelLeft,
  Sun,
} from 'lucide-react';
import type { GithubAlertType, ThemeMode } from '../types';

export interface TitleBarActions {
  onNewFile: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onOpenRecentFile: (path: string) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onExportHtml: () => void;
  onExportPdf: () => void;
  onPrintPdf: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onFind: () => void;
  onCopyMarkdown: () => void;
  onHeading: (level: number) => void;
  onParagraph: () => void;
  onInsertTable: () => void;
  onInsertCodeBlock: () => void;
  onInsertMermaid: () => void;
  onInsertMathBlock: () => void;
  onInsertAlert: (type: GithubAlertType) => void;
  onToggleBlockquote: () => void;
  onToggleBulletList: () => void;
  onToggleOrderedList: () => void;
  onToggleTaskList: () => void;
  onInsertHorizontalRule: () => void;
  onToggleBold: () => void;
  onToggleItalic: () => void;
  onToggleUnderline: () => void;
  onToggleStrike: () => void;
  onToggleCode: () => void;
  onInsertInlineMath: () => void;
  onInsertLink: () => void;
  onInsertImage: () => void;
  onClearFormat: () => void;
  onToggleSidebar: () => void;
  onToggleSourceMode: () => void;
  onSetTheme: (theme: ThemeMode) => void;
}

interface TitleBarProps {
  fileName: string;
  isDirty: boolean;
  theme: ThemeMode;
  sidebarOpen: boolean;
  sourceMode: boolean;
  recentFiles: string[];
  actions: TitleBarActions;
}

type MenuId = 'file' | 'edit' | 'paragraph' | 'format' | 'view' | null;

export const TitleBar: React.FC<TitleBarProps> = ({
  fileName,
  isDirty,
  theme,
  sidebarOpen,
  sourceMode,
  recentFiles,
  actions,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const runAndClose = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const toggleMenu = (id: Exclude<MenuId, null>) => {
    setOpenMenu((prev) => (prev === id ? null : id));
  };

  const hoverSwitch = (id: Exclude<MenuId, null>) => {
    if (openMenu !== null && openMenu !== id) {
      setOpenMenu(id);
    }
  };

  return (
    <header className="app-titlebar" ref={barRef}>
      <div className="titlebar-left">
        <div className="app-brand" title="mdloader — Typora-style Markdown Editor">
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 20,
              height: 20,
              borderRadius: 5,
              background: 'var(--gh-fg-default)',
              color: 'var(--gh-canvas-default)',
              fontSize: 11,
              fontWeight: 700,
              fontFamily: 'ui-monospace, monospace',
            }}
          >
            M↓
          </span>
        </div>

        <nav className="menu-bar" aria-label="主菜单">
          {/* File Menu */}
          <div className="menu-trigger-wrap">
            <button
              type="button"
              className={`menu-trigger ${openMenu === 'file' ? 'open' : ''}`}
              onClick={() => toggleMenu('file')}
              onMouseEnter={() => hoverSwitch('file')}
            >
              文件
            </button>
            {openMenu === 'file' && (
              <div className="menu-dropdown">
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onNewFile)}>
                  <span className="menu-item-label">新建文档</span>
                  <span className="menu-shortcut">Ctrl+N</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onOpenFile)}>
                  <span className="menu-item-label">打开文件...</span>
                  <span className="menu-shortcut">Ctrl+O</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onOpenFolder)}>
                  <span className="menu-item-label">打开文件夹...</span>
                  <span className="menu-shortcut">Ctrl+Shift+O</span>
                </button>

                {recentFiles.length > 0 && (
                  <>
                    <div className="menu-separator" />
                    <div className="menu-section-label">最近打开</div>
                    {recentFiles.slice(0, 6).map((path) => {
                      const label = path.split(/[\\/]/).pop() || path;
                      return (
                        <button
                          key={path}
                          type="button"
                          className="menu-item"
                          onClick={() => runAndClose(() => actions.onOpenRecentFile(path))}
                          title={path}
                        >
                          <span className="menu-item-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}

                <div className="menu-separator" />
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onSave)}>
                  <span className="menu-item-label">保存</span>
                  <span className="menu-shortcut">Ctrl+S</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onSaveAs)}>
                  <span className="menu-item-label">另存为...</span>
                  <span className="menu-shortcut">Ctrl+Shift+S</span>
                </button>

                <div className="menu-separator" />
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onExportPdf)}>
                  <span className="menu-item-label">导出为 PDF...</span>
                  <span className="menu-shortcut">Ctrl+Shift+P</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onExportHtml)}>
                  <span className="menu-item-label">导出为 GitHub HTML...</span>
                  <span className="menu-shortcut">Ctrl+Shift+E</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onPrintPdf)}>
                  <span className="menu-item-label">打印...</span>
                  <span className="menu-shortcut">Ctrl+P</span>
                </button>
              </div>
            )}
          </div>

          {/* Edit Menu */}
          <div className="menu-trigger-wrap">
            <button
              type="button"
              className={`menu-trigger ${openMenu === 'edit' ? 'open' : ''}`}
              onClick={() => toggleMenu('edit')}
              onMouseEnter={() => hoverSwitch('edit')}
            >
              编辑
            </button>
            {openMenu === 'edit' && (
              <div className="menu-dropdown">
                <button
                  type="button"
                  className="menu-item"
                  disabled={sourceMode}
                  onClick={() => runAndClose(actions.onUndo)}
                >
                  <span className="menu-item-label">撤销</span>
                  <span className="menu-shortcut">Ctrl+Z</span>
                </button>
                <button
                  type="button"
                  className="menu-item"
                  disabled={sourceMode}
                  onClick={() => runAndClose(actions.onRedo)}
                >
                  <span className="menu-item-label">重做</span>
                  <span className="menu-shortcut">Ctrl+Y</span>
                </button>
                <div className="menu-separator" />
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onFind)}>
                  <span className="menu-item-label">查找文本</span>
                  <span className="menu-shortcut">Ctrl+F</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onCopyMarkdown)}>
                  <span className="menu-item-label">复制全文 Markdown</span>
                </button>
              </div>
            )}
          </div>

          {/* Paragraph Menu */}
          <div className="menu-trigger-wrap">
            <button
              type="button"
              className={`menu-trigger ${openMenu === 'paragraph' ? 'open' : ''}`}
              onClick={() => toggleMenu('paragraph')}
              onMouseEnter={() => hoverSwitch('paragraph')}
            >
              段落
            </button>
            {openMenu === 'paragraph' && (
              <div className="menu-dropdown">
                {[1, 2, 3, 4, 5, 6].map((level) => (
                  <button
                    key={level}
                    type="button"
                    className="menu-item"
                    disabled={sourceMode}
                    onClick={() => runAndClose(() => actions.onHeading(level))}
                  >
                    <span className="menu-item-label">{level} 级标题</span>
                    <span className="menu-shortcut">Ctrl+{level}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="menu-item"
                  disabled={sourceMode}
                  onClick={() => runAndClose(actions.onParagraph)}
                >
                  <span className="menu-item-label">普通段落</span>
                  <span className="menu-shortcut">Ctrl+0</span>
                </button>
                <div className="menu-separator" />
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertTable)}>
                  <span className="menu-item-label">插入表格</span>
                  <span className="menu-shortcut">Ctrl+T</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertCodeBlock)}>
                  <span className="menu-item-label">代码块</span>
                  <span className="menu-shortcut">Ctrl+Shift+K</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertMermaid)}>
                  <span className="menu-item-label">Mermaid 流程图</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertMathBlock)}>
                  <span className="menu-item-label">LaTeX 公式块</span>
                  <span className="menu-shortcut">Ctrl+Shift+M</span>
                </button>
                <div className="menu-separator" />
                <div className="menu-section-label">GitHub 提示框</div>
                {(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as GithubAlertType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="menu-item"
                    disabled={sourceMode}
                    onClick={() => runAndClose(() => actions.onInsertAlert(t))}
                  >
                    <span className="menu-item-label">[!{t}]</span>
                  </button>
                ))}
                <div className="menu-separator" />
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleBlockquote)}>
                  <span className="menu-item-label">引用</span>
                  <span className="menu-shortcut">Ctrl+Shift+Q</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleOrderedList)}>
                  <span className="menu-item-label">有序列表</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleBulletList)}>
                  <span className="menu-item-label">无序列表</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleTaskList)}>
                  <span className="menu-item-label">任务列表</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertHorizontalRule)}>
                  <span className="menu-item-label">水平分割线</span>
                </button>
              </div>
            )}
          </div>

          {/* Format Menu */}
          <div className="menu-trigger-wrap">
            <button
              type="button"
              className={`menu-trigger ${openMenu === 'format' ? 'open' : ''}`}
              onClick={() => toggleMenu('format')}
              onMouseEnter={() => hoverSwitch('format')}
            >
              格式
            </button>
            {openMenu === 'format' && (
              <div className="menu-dropdown">
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleBold)}>
                  <span className="menu-item-label">加粗</span>
                  <span className="menu-shortcut">Ctrl+B</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleItalic)}>
                  <span className="menu-item-label">斜体</span>
                  <span className="menu-shortcut">Ctrl+I</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleUnderline)}>
                  <span className="menu-item-label">下划线</span>
                  <span className="menu-shortcut">Ctrl+U</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleStrike)}>
                  <span className="menu-item-label">删除线</span>
                  <span className="menu-shortcut">Alt+Shift+5</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onToggleCode)}>
                  <span className="menu-item-label">行内代码</span>
                  <span className="menu-shortcut">Ctrl+Shift+`</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertInlineMath)}>
                  <span className="menu-item-label">行内公式</span>
                </button>
                <div className="menu-separator" />
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertLink)}>
                  <span className="menu-item-label">超链接</span>
                  <span className="menu-shortcut">Ctrl+K</span>
                </button>
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onInsertImage)}>
                  <span className="menu-item-label">插入图片</span>
                  <span className="menu-shortcut">Ctrl+Shift+I</span>
                </button>
                <div className="menu-separator" />
                <button type="button" className="menu-item" disabled={sourceMode} onClick={() => runAndClose(actions.onClearFormat)}>
                  <span className="menu-item-label">清除样式</span>
                </button>
              </div>
            )}
          </div>

          {/* View & Theme Menu */}
          <div className="menu-trigger-wrap">
            <button
              type="button"
              className={`menu-trigger ${openMenu === 'view' ? 'open' : ''}`}
              onClick={() => toggleMenu('view')}
              onMouseEnter={() => hoverSwitch('view')}
            >
              视图
            </button>
            {openMenu === 'view' && (
              <div className="menu-dropdown">
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onToggleSidebar)}>
                  <span className="menu-item-label">{sidebarOpen ? '✓ ' : ''}显示侧边栏</span>
                  <span className="menu-shortcut">Ctrl+Shift+L</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(actions.onToggleSourceMode)}>
                  <span className="menu-item-label">{sourceMode ? '✓ ' : ''}源代码模式</span>
                  <span className="menu-shortcut">Ctrl+/</span>
                </button>
                <div className="menu-separator" />
                <div className="menu-section-label">GitHub 主题</div>
                <button type="button" className="menu-item" onClick={() => runAndClose(() => actions.onSetTheme('light'))}>
                  <span className="menu-item-label">{theme === 'light' ? '✓ ' : ''}GitHub Light（浅色）</span>
                </button>
                <button type="button" className="menu-item" onClick={() => runAndClose(() => actions.onSetTheme('dark'))}>
                  <span className="menu-item-label">{theme === 'dark' ? '✓ ' : ''}GitHub Dark（深色）</span>
                </button>
              </div>
            )}
          </div>
        </nav>
      </div>

      <div className="titlebar-center" title={fileName}>
        <span className="doc-filename">{fileName}</span>
        {isDirty && (
          <span className="dirty-dot" title="有未保存的更改">
            ●
          </span>
        )}
      </div>

      <div className="titlebar-right">
        <button
          type="button"
          className={`icon-btn ${sidebarOpen ? 'active' : ''}`}
          onClick={actions.onToggleSidebar}
          title="显示/隐藏侧边栏 (Ctrl+Shift+L)"
        >
          <PanelLeft size={15} />
        </button>

        <button
          type="button"
          className={`icon-btn ${sourceMode ? 'active' : ''}`}
          onClick={actions.onToggleSourceMode}
          title="切换源代码模式 (Ctrl+/)"
        >
          <Code2 size={15} />
          <span>{sourceMode ? '源码' : '预览'}</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => actions.onSetTheme(theme === 'light' ? 'dark' : 'light')}
          title={theme === 'light' ? '切换到 GitHub Dark 深色主题' : '切换到 GitHub Light 浅色主题'}
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          <span>{theme === 'light' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </header>
  );
};
