import React, { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { ArrowDown, ArrowUp, Replace, X } from 'lucide-react';
import {
  clearEditorSearch,
  replaceAllEditorMatches,
  replaceCurrentEditorMatch,
  setEditorSearchActive,
  setEditorSearchQuery,
  stepEditorSearch,
} from '../editor/extensions/SearchExtension';
import type { SourceEditorHandle } from '../editor/SourceEditor';

/** Request to show a specific match (e.g. from folder search results). */
export interface FindJumpRequest {
  query: string;
  /** 0-based index of the match among all matches in the Markdown source. */
  occurrence: number;
  /** 1-based source line, used in source mode. */
  line: number;
  nonce: number;
}

interface FindBarProps {
  open: boolean;
  sourceMode: boolean;
  editor: Editor | null;
  sourceEditorRef: React.RefObject<SourceEditorHandle | null>;
  jumpRequest: FindJumpRequest | null;
  onClose: () => void;
}

export const FindBar: React.FC<FindBarProps> = ({
  open,
  sourceMode,
  editor,
  sourceEditorRef,
  jumpRequest,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [stats, setStats] = useState<{ total: number; current: number }>({ total: 0, current: 0 });
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    } else if (!open) {
      clearEditorSearch(editor);
      setStats({ total: 0, current: 0 });
    }
  }, [open, editor]);

  // Re-run search when query or editor mode changes while open
  useEffect(() => {
    if (!open) return;
    if (sourceMode) {
      setStats(sourceEditorRef.current?.countMatches(query) ?? { total: 0, current: 0 });
    } else {
      setStats(setEditorSearchQuery(editor, query));
    }
  }, [open, query, sourceMode, editor, sourceEditorRef]);

  // Jump to a specific match requested from outside (folder search).
  const handledJumpRef = useRef<number | null>(null);
  useEffect(() => {
    if (!open || !jumpRequest || handledJumpRef.current === jumpRequest.nonce) return;
    let cancelled = false;
    let attempts = 0;
    const apply = () => {
      if (cancelled) return;
      if (sourceMode) {
        const handle = sourceEditorRef.current;
        if (!handle) {
          // The source editor is lazy-loaded; retry briefly.
          if (attempts++ < 20) window.setTimeout(apply, 50);
          return;
        }
        handle.scrollToLine(jumpRequest.line);
        setStats(handle.findMatch(jumpRequest.query, 1));
      } else {
        if (!editor) return;
        setEditorSearchQuery(editor, jumpRequest.query);
        setStats(setEditorSearchActive(editor, jumpRequest.occurrence));
      }
      handledJumpRef.current = jumpRequest.nonce;
    };
    setQuery(jumpRequest.query);
    apply();
    return () => {
      cancelled = true;
    };
  }, [open, jumpRequest, sourceMode, editor, sourceEditorRef]);

  if (!open) return null;

  const handleStep = (delta: 1 | -1) => {
    if (!query) return;
    if (sourceMode) {
      const next = sourceEditorRef.current?.findMatch(query, delta) ?? { total: 0, current: 0 };
      setStats(next);
    } else {
      const next = stepEditorSearch(editor, delta);
      setStats(next);
    }
  };

  const handleReplaceCurrent = () => {
    if (!query) return;
    if (sourceMode) {
      const next = sourceEditorRef.current?.replaceCurrent(query, replacement) ?? {
        total: 0,
        current: 0,
      };
      setStats(next);
    } else {
      const next = replaceCurrentEditorMatch(editor, replacement);
      setStats(next);
    }
  };

  const handleReplaceAll = () => {
    if (!query) return;
    if (sourceMode) {
      sourceEditorRef.current?.replaceAll(query, replacement);
      setStats({ total: 0, current: 0 });
    } else {
      replaceAllEditorMatches(editor, replacement);
      setStats({ total: 0, current: 0 });
    }
  };

  const handleClose = () => {
    clearEditorSearch(editor);
    onClose();
  };

  return (
    <div className="find-bar" role="search" aria-label="查找与替换">
      <div className="find-row">
        <button
          type="button"
          className={`icon-btn ${showReplace ? 'active' : ''}`}
          onClick={() => setShowReplace((v) => !v)}
          title="展开/收起替换"
        >
          <Replace size={14} />
        </button>
        <input
          ref={inputRef}
          type="text"
          className="find-input"
          value={query}
          placeholder="在文档中查找..."
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleStep(e.shiftKey ? -1 : 1);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              handleClose();
            }
          }}
        />
        <span className="find-counter">
          {query ? (stats.total > 0 ? `${stats.current}/${stats.total}` : '0/0') : ''}
        </span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => handleStep(-1)}
          title="上一个 (Shift+Enter)"
          disabled={stats.total === 0}
        >
          <ArrowUp size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={() => handleStep(1)}
          title="下一个 (Enter)"
          disabled={stats.total === 0}
        >
          <ArrowDown size={14} />
        </button>
        <button type="button" className="icon-btn" onClick={handleClose} title="关闭 (Esc)">
          <X size={14} />
        </button>
      </div>

      {showReplace && (
        <div className="find-row">
          <input
            type="text"
            className="find-input"
            value={replacement}
            placeholder="替换为..."
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleReplaceCurrent();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                handleClose();
              }
            }}
          />
          <button
            type="button"
            className="code-action-btn"
            onClick={handleReplaceCurrent}
            disabled={stats.total === 0}
          >
            替换
          </button>
          <button
            type="button"
            className="code-action-btn"
            onClick={handleReplaceAll}
            disabled={stats.total === 0}
          >
            全部替换
          </button>
        </div>
      )}
    </div>
  );
};
