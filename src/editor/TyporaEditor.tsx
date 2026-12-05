import React, { useEffect, useMemo, useRef } from 'react';
import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { createEditorExtensions } from './extensions';
import { TableToolbar } from './TableToolbar';
import { tauriApi } from '../api/tauri';
import type { ThemeMode } from '../types';

interface TyporaEditorProps {
  initialDoc: JSONContent;
  docKey: string;
  baseDir: string | null;
  theme: ThemeMode;
  /** Called on every content change. Cheap: no serialisation happens here. */
  onDocChange: () => void;
  onEditorReady: (editor: Editor | null) => void;
  /** Called after content for `docKey` has been loaded into the editor. */
  onContentLoaded: (editor: Editor, docKey: string) => void;
  onActiveHeadingChange?: (index: number) => void;
}

const HEADING_SELECTOR =
  '.markdown-body .ProseMirror h1, .markdown-body .ProseMirror h2, .markdown-body .ProseMirror h3, .markdown-body .ProseMirror h4, .markdown-body .ProseMirror h5, .markdown-body .ProseMirror h6';

export const TyporaEditor: React.FC<TyporaEditorProps> = ({
  initialDoc,
  docKey,
  baseDir,
  theme,
  onDocChange,
  onEditorReady,
  onContentLoaded,
  onActiveHeadingChange,
}) => {
  const baseDirRef = useRef<string | null>(baseDir);
  baseDirRef.current = baseDir;
  const callbacksRef = useRef({ onDocChange, onContentLoaded });
  callbacksRef.current = { onDocChange, onContentLoaded };

  const loadedKeyRef = useRef<string | null>(null);

  const extensions = useMemo(
    () => createEditorExtensions({ getBaseDir: () => baseDirRef.current }),
    [],
  );

  const editor = useEditor({
    immediatelyRender: false,
    // Re-rendering React on every keystroke is unnecessary; components that need editor
    // state subscribe to it selectively (see TableToolbar).
    shouldRerenderOnTransaction: false,
    extensions,
    content: initialDoc,
    editorProps: {
      attributes: {
        spellcheck: 'false',
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const linkEl = target?.closest('a');
        if (linkEl && (event.ctrlKey || event.metaKey)) {
          const href = linkEl.getAttribute('href');
          if (href) {
            event.preventDefault();
            if (/^https?:|^mailto:/i.test(href)) {
              tauriApi.openExternalUrl(href).catch(() => {});
            }
            return true;
          }
        }
        return false;
      },
    },
    onUpdate({ transaction }) {
      if (transaction.docChanged) {
        callbacksRef.current.onDocChange();
      }
    },
  });

  useEffect(() => {
    onEditorReady(editor ?? null);
    return () => onEditorReady(null);
  }, [editor, onEditorReady]);

  // Load new content (file switch / mode switch) and report it, so the caller can map
  // editor blocks back to their source.
  useEffect(() => {
    if (!editor || loadedKeyRef.current === docKey) return;
    if (loadedKeyRef.current !== null) {
      editor.commands.setContent(initialDoc, { emitUpdate: false });
    }
    loadedKeyRef.current = docKey;
    callbacksRef.current.onContentLoaded(editor, docKey);
  }, [docKey, initialDoc, editor]);

  // Track the heading at the top of the viewport for the outline highlight.
  useEffect(() => {
    if (!onActiveHeadingChange) return;
    const container = document.getElementById('editor-scroll-container');
    if (!container) return;

    let rafId = 0;
    const updateActive = () => {
      rafId = 0;
      const headings = container.querySelectorAll(HEADING_SELECTOR);
      if (headings.length === 0) {
        onActiveHeadingChange(-1);
        return;
      }
      const containerTop = container.getBoundingClientRect().top;
      let activeIdx = 0;
      for (let i = 0; i < headings.length; i += 1) {
        if (headings[i].getBoundingClientRect().top - containerTop <= 120) {
          activeIdx = i;
        } else {
          break;
        }
      }
      onActiveHeadingChange(activeIdx);
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateActive);
    };

    updateActive();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [docKey, onActiveHeadingChange]);

  return (
    <div className="editor-scroll-container" id="editor-scroll-container">
      <div className="markdown-page-wrapper">
        {editor && <TableToolbar editor={editor} />}
        <article className="markdown-body" data-theme={theme}>
          <EditorContent editor={editor} />
        </article>
      </div>
    </div>
  );
};

export const EDITOR_HEADING_SELECTOR = HEADING_SELECTOR;
