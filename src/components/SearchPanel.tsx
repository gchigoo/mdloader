import React, { useEffect, useRef, useState } from 'react';
import { CaseSensitive, FileText, Loader2, Search } from 'lucide-react';
import { tauriApi } from '../api/tauri';
import type { SearchMatch, SearchResponse } from '../types';

interface SearchPanelProps {
  rootPath: string | null;
  onOpenMatch: (path: string, query: string, match: SearchMatch) => void;
  onOpenFolder: () => void;
}

const SEARCH_DEBOUNCE_MS = 250;

function Preview({ match }: { match: SearchMatch }) {
  const { preview, previewStart, previewLen } = match;
  return (
    <span className="search-preview">
      {preview.slice(0, previewStart)}
      <mark>{preview.slice(previewStart, previewStart + previewLen)}</mark>
      {preview.slice(previewStart + previewLen)}
    </span>
  );
}

/** Full-text search across the open folder, executed by the Rust backend. */
export const SearchPanel: React.FC<SearchPanelProps> = ({ rootPath, onOpenMatch, onOpenFolder }) => {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!rootPath || !query.trim()) {
      setResponse(null);
      setLoading(false);
      setError(null);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      tauriApi
        .searchInFolder(rootPath, query, caseSensitive)
        .then((res) => {
          if (stale || res.cancelled) return;
          setResponse(res);
          setError(null);
          setCollapsed(new Set());
        })
        .catch((err) => {
          if (!stale) setError(String(err));
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [rootPath, query, caseSensitive]);

  // Stop a running search when the panel closes.
  useEffect(() => () => tauriApi.cancelSearch(), []);

  if (!rootPath) {
    return (
      <div className="sidebar-empty">
        打开文件夹后即可全文搜索。
        <br />
        <button type="button" className="sidebar-btn-primary" onClick={onOpenFolder}>
          打开文件夹...
        </button>
      </div>
    );
  }

  const toggleFile = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="search-panel">
      <div className="files-toolbar">
        <div className="search-input-wrap">
          <Search size={13} className="search-input-icon" />
          <input
            ref={inputRef}
            type="text"
            className="files-search search-input"
            value={query}
            placeholder="在文件夹中搜索..."
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
            }}
          />
        </div>
        <button
          type="button"
          className={`icon-btn ${caseSensitive ? 'active' : ''}`}
          onClick={() => setCaseSensitive((v) => !v)}
          title="区分大小写"
        >
          <CaseSensitive size={15} />
        </button>
      </div>

      <div className="search-summary">
        {loading ? (
          <span className="search-loading">
            <Loader2 size={12} className="spin" /> 搜索中...
          </span>
        ) : error ? (
          <span className="search-error">{error}</span>
        ) : response ? (
          <span>
            {response.totalMatches} 处结果 · {response.results.length} 个文件 · {response.filesScanned}{' '}
            个已扫描 · {response.elapsedMs} ms
            {response.truncated ? '（结果过多，已截断）' : ''}
          </span>
        ) : null}
      </div>

      {response?.results.map((file) => {
        const isCollapsed = collapsed.has(file.path);
        return (
          <div key={file.path} className="search-file">
            <button
              type="button"
              className="search-file-header"
              onClick={() => toggleFile(file.path)}
              title={file.relPath}
            >
              <FileText size={13} />
              <span className="search-file-name">{file.name}</span>
              <span className="search-file-dir">{file.relPath}</span>
              <span className="search-file-count">{file.totalInFile}</span>
            </button>
            {!isCollapsed &&
              file.matches.map((match) => (
                <button
                  key={`${file.path}:${match.occurrence}`}
                  type="button"
                  className="search-match"
                  onClick={() => onOpenMatch(file.path, query, match)}
                >
                  <span className="search-match-line">{match.line}</span>
                  <Preview match={match} />
                </button>
              ))}
            {!isCollapsed && file.totalInFile > file.matches.length && (
              <div className="search-more">还有 {file.totalInFile - file.matches.length} 处未显示</div>
            )}
          </div>
        );
      })}

      {response && !loading && response.results.length === 0 && (
        <div className="sidebar-empty">没有找到匹配内容</div>
      )}
    </div>
  );
};
