import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import { SearchPanel } from './SearchPanel';
import type {
  FileTreeNode,
  FolderTreePayload,
  OutlineItem,
  SearchMatch,
  SidebarTab,
} from '../types';

interface SidebarProps {
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  outline: OutlineItem[];
  activeHeadingIndex: number;
  onSelectHeading: (item: OutlineItem) => void;
  folderTree: FolderTreePayload | null;
  activeFilePath: string | null;
  onOpenFolder: () => void;
  onOpenFileByPath: (path: string) => void;
  onCreateNewFile: (targetDir?: string) => void;
  onRenameFile: (path: string, currentName: string) => void;
  onDeleteFile: (path: string, fileName: string) => void;
  onOpenSearchMatch: (path: string, query: string, match: SearchMatch) => void;
}

function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  if (!query.trim()) return nodes;
  const q = query.trim().toLowerCase();
  const filtered: FileTreeNode[] = [];

  for (const node of nodes) {
    if (node.isDir) {
      const children = filterTreeNodes(node.children ?? [], q);
      if (children.length > 0 || node.name.toLowerCase().includes(q)) {
        filtered.push({ ...node, children });
      }
    } else if (node.name.toLowerCase().includes(q)) {
      filtered.push(node);
    }
  }
  return filtered;
}

interface TreeRowProps {
  node: FileTreeNode;
  depth: number;
  activeFilePath: string | null;
  forceExpand: boolean;
  onOpenFile: (path: string) => void;
  onCreateInDir: (dirPath: string) => void;
  onRenameFile: (path: string, name: string) => void;
  onDeleteFile: (path: string, name: string) => void;
}

const TreeNodeRow: React.FC<TreeRowProps> = ({
  node,
  depth,
  activeFilePath,
  forceExpand,
  onOpenFile,
  onCreateInDir,
  onRenameFile,
  onDeleteFile,
}) => {
  const [expanded, setExpanded] = useState(depth === 0);
  const isExpanded = forceExpand || expanded;
  const isActive =
    !node.isDir &&
    activeFilePath !== null &&
    node.path.toLowerCase() === activeFilePath.toLowerCase();

  return (
    <div>
      <div className={`tree-row-wrap ${isActive ? 'active' : ''}`}>
        <button
          type="button"
          className={`tree-row ${isActive ? 'active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => {
            if (node.isDir) {
              setExpanded((v) => !v);
            } else {
              onOpenFile(node.path);
            }
          }}
          title={node.path}
        >
          {node.isDir ? (
            <>
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Folder size={14} style={{ flexShrink: 0, color: 'var(--gh-fg-muted)' }} />
            </>
          ) : (
            <FileText size={14} style={{ flexShrink: 0, marginLeft: 16, color: 'var(--gh-fg-muted)' }} />
          )}
          <span className="tree-row-name">{node.name}</span>
        </button>

        <div className="tree-row-actions">
          {node.isDir ? (
            <button
              type="button"
              className="tree-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                onCreateInDir(node.path);
              }}
              title="在此文件夹新建 Markdown 文件"
            >
              <FilePlus2 size={12} />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="tree-action-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onRenameFile(node.path, node.name);
                }}
                title="重命名"
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                className="tree-action-btn danger"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteFile(node.path, node.name);
                }}
                title="删除文件"
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>
      </div>

      {node.isDir &&
        isExpanded &&
        (node.children ?? []).map((child) => (
          <TreeNodeRow
            key={child.path}
            node={child}
            depth={depth + 1}
            activeFilePath={activeFilePath}
            forceExpand={forceExpand}
            onOpenFile={onOpenFile}
            onCreateInDir={onCreateInDir}
            onRenameFile={onRenameFile}
            onDeleteFile={onDeleteFile}
          />
        ))}
    </div>
  );
};

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  outline,
  activeHeadingIndex,
  onSelectHeading,
  folderTree,
  activeFilePath,
  onOpenFolder,
  onOpenFileByPath,
  onCreateNewFile,
  onRenameFile,
  onDeleteFile,
  onOpenSearchMatch,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const visibleNodes = useMemo(() => {
    if (!folderTree) return [];
    return filterTreeNodes(folderTree.nodes, searchQuery);
  }, [folderTree, searchQuery]);

  return (
    <aside className="app-sidebar" aria-label="侧边栏">
      <div className="sidebar-tabs">
        <button
          type="button"
          className={`sidebar-tab ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => onTabChange('outline')}
        >
          <ListTree size={14} />
          <span>大纲</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => onTabChange('files')}
        >
          <FolderOpen size={14} />
          <span>文件</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab ${activeTab === 'search' ? 'active' : ''}`}
          onClick={() => onTabChange('search')}
          title="在文件夹中搜索 (Ctrl+Shift+F)"
        >
          <Search size={14} />
          <span>搜索</span>
        </button>
      </div>

      <div className="sidebar-body">
        {activeTab === 'search' ? (
          <SearchPanel
            rootPath={folderTree?.rootPath ?? null}
            onOpenMatch={onOpenSearchMatch}
            onOpenFolder={onOpenFolder}
          />
        ) : activeTab === 'outline' ? (
          outline.length === 0 ? (
            <div className="sidebar-empty">
              当前文档暂无标题。
              <br />
              输入 <code># 标题</code> 即可实时生成大纲。
            </div>
          ) : (
            <div className="outline-list">
              {outline.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`outline-item level-${item.level} ${activeHeadingIndex === item.index ? 'active' : ''}`}
                  style={{ paddingLeft: 8 + (item.level - 1) * 14 }}
                  onClick={() => onSelectHeading(item)}
                  title={item.text}
                >
                  {item.text}
                </button>
              ))}
            </div>
          )
        ) : !folderTree ? (
          <div className="sidebar-empty">
            尚未打开文件夹。
            <br />
            <button type="button" className="sidebar-btn-primary" onClick={onOpenFolder}>
              打开文件夹...
            </button>
          </div>
        ) : (
          <div>
            <div className="files-toolbar">
              <input
                type="text"
                className="files-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选 Markdown 文件..."
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => onCreateNewFile()}
                title="在根目录新建 Markdown 文件"
              >
                <FilePlus2 size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onOpenFolder}
                title="切换文件夹"
              >
                <FolderOpen size={14} />
              </button>
            </div>

            <div className="folder-header" title={folderTree.rootPath}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {folderTree.rootName}
              </span>
            </div>

            {visibleNodes.length === 0 ? (
              <div className="sidebar-empty">未找到匹配的 Markdown 文件</div>
            ) : (
              visibleNodes.map((node) => (
                <TreeNodeRow
                  key={node.path}
                  node={node}
                  depth={0}
                  activeFilePath={activeFilePath}
                  forceExpand={searchQuery.trim().length > 0}
                  onOpenFile={onOpenFileByPath}
                  onCreateInDir={(dirPath) => onCreateNewFile(dirPath)}
                  onRenameFile={onRenameFile}
                  onDeleteFile={onDeleteFile}
                />
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
