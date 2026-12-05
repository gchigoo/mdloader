import React from 'react';
import { Code2, Eye, PanelLeft } from 'lucide-react';
import type { DocStats, ThemeMode } from '../types';

interface StatusBarProps {
  stats: DocStats;
  sourceMode: boolean;
  sidebarOpen: boolean;
  theme: ThemeMode;
  onToggleSidebar: () => void;
  onToggleSourceMode: () => void;
  onToggleTheme: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  stats,
  sourceMode,
  sidebarOpen,
  theme,
  onToggleSidebar,
  onToggleSourceMode,
  onToggleTheme,
}) => {
  return (
    <footer className="app-statusbar">
      <div className="statusbar-group">
        <button
          type="button"
          className={`statusbar-btn ${sidebarOpen ? 'active' : ''}`}
          onClick={onToggleSidebar}
          title="侧边栏 (Ctrl+Shift+L)"
        >
          <PanelLeft size={13} />
          <span>大纲 / 文件</span>
        </button>
        <button
          type="button"
          className={`statusbar-btn ${sourceMode ? 'active' : ''}`}
          onClick={onToggleSourceMode}
          title="源代码模式 (Ctrl+/)"
        >
          {sourceMode ? <Code2 size={13} /> : <Eye size={13} />}
          <span>{sourceMode ? '源代码模式' : '实时渲染'}</span>
        </button>
      </div>

      <div className="statusbar-group">
        <span>{stats.words} 词</span>
        <span>{stats.characters} 字符</span>
        <span>{stats.lines} 行</span>
        <span>约 {stats.readingMinutes} 分钟阅读</span>
        <button
          type="button"
          className="statusbar-btn"
          onClick={onToggleTheme}
          title="点击切换 GitHub 浅色/深色主题"
        >
          {theme === 'light' ? 'GitHub Light' : 'GitHub Dark'}
        </button>
      </div>
    </footer>
  );
};
