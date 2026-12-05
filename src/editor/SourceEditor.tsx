import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { ThemeMode } from '../types';

export interface SourceEditorHandle {
  countMatches: (query: string) => { total: number; current: number };
  findMatch: (query: string, delta: 1 | -1) => { total: number; current: number };
  replaceCurrent: (query: string, replacement: string) => { total: number; current: number };
  replaceAll: (query: string, replacement: string) => number;
  scrollToLine: (lineNumber: number) => void;
}

interface SourceEditorProps {
  /** Content to load; only applied when `docKey` changes. */
  value: string;
  docKey: string;
  theme: ThemeMode;
  onChange: (nextValue: string) => void;
}

function findTextRanges(docText: string, query: string): Array<{ from: number; to: number }> {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const hay = docText.toLowerCase();
  const ranges: Array<{ from: number; to: number }> = [];
  let offset = 0;
  while (offset <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, offset);
    if (idx === -1) break;
    ranges.push({ from: idx, to: idx + needle.length });
    offset = idx + Math.max(1, needle.length);
  }
  return ranges;
}

function buildGithubCmHighlight(theme: ThemeMode) {
  const isDark = theme === 'dark';
  const style = HighlightStyle.define([
    {
      tag: tags.heading,
      color: isDark ? '#79c0ff' : '#0550ae',
      fontWeight: '700',
    },
    {
      tag: tags.strong,
      color: isDark ? '#f0f6fc' : '#1f2328',
      fontWeight: '700',
    },
    {
      tag: tags.emphasis,
      color: isDark ? '#f0f6fc' : '#1f2328',
      fontStyle: 'italic',
    },
    {
      tag: tags.strikethrough,
      textDecoration: 'line-through',
      color: isDark ? '#9198a1' : '#59636e',
    },
    {
      tag: [tags.link, tags.url],
      color: isDark ? '#2f81f7' : '#0969da',
      textDecoration: 'underline',
    },
    {
      tag: [tags.monospace, tags.processingInstruction],
      color: isDark ? '#a5d6ff' : '#0a3069',
    },
    {
      tag: tags.quote,
      color: isDark ? '#3fb950' : '#116329',
    },
    {
      tag: [tags.keyword, tags.operator],
      color: isDark ? '#ff7b72' : '#cf222e',
    },
    {
      tag: [tags.string, tags.attributeValue],
      color: isDark ? '#a5d6ff' : '#0a3069',
    },
    {
      tag: [tags.number, tags.bool, tags.atom],
      color: isDark ? '#79c0ff' : '#0550ae',
    },
    {
      tag: [tags.comment, tags.meta],
      color: isDark ? '#8b949e' : '#6e7781',
    },
    {
      tag: [tags.function(tags.variableName), tags.propertyName],
      color: isDark ? '#d2a8ff' : '#8250df',
    },
  ]);
  return syntaxHighlighting(style);
}

function buildGithubCmTheme(theme: ThemeMode) {
  const isDark = theme === 'dark';
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: isDark ? '#0d1117' : '#ffffff',
        color: isDark ? '#f0f6fc' : '#1f2328',
        fontFamily:
          'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      },
      '.cm-scroller': {
        overflow: 'auto',
        padding: '28px 0 96px',
      },
      '.cm-content': {
        maxWidth: '880px',
        margin: '0 auto',
        padding: '0 40px',
        caretColor: isDark ? '#2f81f7' : '#0969da',
        lineHeight: '1.65',
      },
      '.cm-gutters': {
        backgroundColor: isDark ? '#0d1117' : '#ffffff',
        color: isDark ? '#6e7681' : '#8c959f',
        borderRight: `1px solid ${isDark ? '#21262d' : '#eaeef2'}`,
      },
      '.cm-activeLine': {
        backgroundColor: isDark ? 'rgba(110, 118, 129, 0.1)' : 'rgba(208, 215, 222, 0.22)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: isDark ? '#f0f6fc' : '#1f2328',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
        backgroundColor: isDark ? 'rgba(47, 129, 247, 0.28)' : 'rgba(9, 105, 218, 0.16)',
      },
    },
    { dark: isDark },
  );
}

export const SourceEditor = forwardRef<SourceEditorHandle, SourceEditorProps>(
  ({ value, docKey, theme, onChange }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const themeCompartmentRef = useRef(new Compartment());
    const highlightCompartmentRef = useRef(new Compartment());
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useImperativeHandle(ref, () => ({
      countMatches(query: string) {
        const view = viewRef.current;
        if (!view || !query) return { total: 0, current: 0 };
        const text = view.state.doc.toString();
        const ranges = findTextRanges(text, query);
        if (ranges.length === 0) return { total: 0, current: 0 };
        const sel = view.state.selection.main;
        const idx = ranges.findIndex((r) => r.from === sel.from && r.to === sel.to);
        return { total: ranges.length, current: idx >= 0 ? idx + 1 : 0 };
      },

      findMatch(query: string, delta: 1 | -1) {
        const view = viewRef.current;
        if (!view || !query) return { total: 0, current: 0 };
        const text = view.state.doc.toString();
        const ranges = findTextRanges(text, query);
        if (ranges.length === 0) return { total: 0, current: 0 };

        const sel = view.state.selection.main;
        let nextIdx = 0;
        const exactIdx = ranges.findIndex((r) => r.from === sel.from && r.to === sel.to);
        if (exactIdx >= 0) {
          nextIdx = (exactIdx + delta + ranges.length) % ranges.length;
        } else if (delta > 0) {
          const after = ranges.findIndex((r) => r.from >= sel.to);
          nextIdx = after >= 0 ? after : 0;
        } else {
          let before = -1;
          for (let i = ranges.length - 1; i >= 0; i -= 1) {
            if (ranges[i].to <= sel.from) {
              before = i;
              break;
            }
          }
          nextIdx = before >= 0 ? before : ranges.length - 1;
        }

        const target = ranges[nextIdx];
        view.dispatch({
          selection: { anchor: target.from, head: target.to },
          effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
        });
        return { total: ranges.length, current: nextIdx + 1 };
      },

      replaceCurrent(query: string, replacement: string) {
        const view = viewRef.current;
        if (!view || !query) return { total: 0, current: 0 };
        const text = view.state.doc.toString();
        const ranges = findTextRanges(text, query);
        if (ranges.length === 0) return { total: 0, current: 0 };

        const sel = view.state.selection.main;
        const exactIdx = ranges.findIndex((r) => r.from === sel.from && r.to === sel.to);
        const target = exactIdx >= 0 ? ranges[exactIdx] : ranges[0];

        view.dispatch({
          changes: { from: target.from, to: target.to, insert: replacement },
          selection: { anchor: target.from + replacement.length },
        });

        const nextRanges = findTextRanges(view.state.doc.toString(), query);
        if (nextRanges.length === 0) return { total: 0, current: 0 };
        const nextAfter = nextRanges.findIndex((r) => r.from >= target.from + replacement.length);
        const nextIdx = nextAfter >= 0 ? nextAfter : 0;
        const nextTarget = nextRanges[nextIdx];
        view.dispatch({
          selection: { anchor: nextTarget.from, head: nextTarget.to },
          effects: EditorView.scrollIntoView(nextTarget.from, { y: 'center' }),
        });
        return { total: nextRanges.length, current: nextIdx + 1 };
      },

      replaceAll(query: string, replacement: string) {
        const view = viewRef.current;
        if (!view || !query) return 0;
        const ranges = findTextRanges(view.state.doc.toString(), query);
        if (ranges.length === 0) return 0;
        view.dispatch({
          changes: ranges.map((r) => ({ from: r.from, to: r.to, insert: replacement })),
        });
        return ranges.length;
      },

      scrollToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const clampedLine = Math.min(Math.max(1, lineNumber), view.state.doc.lines);
        const lineInfo = view.state.doc.line(clampedLine);
        view.dispatch({
          selection: { anchor: lineInfo.from },
          effects: EditorView.scrollIntoView(lineInfo.from, { y: 'start', yMargin: 40 }),
        });
        view.focus();
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;

      const state = EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          EditorView.lineWrapping,
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          themeCompartmentRef.current.of(buildGithubCmTheme(theme)),
          highlightCompartmentRef.current.of(buildGithubCmHighlight(theme)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: containerRef.current,
      });
      viewRef.current = view;
      view.focus();

      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, []);

    // Update CodeMirror theme & syntax palette without recreating editor state
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: [
          themeCompartmentRef.current.reconfigure(buildGithubCmTheme(theme)),
          highlightCompartmentRef.current.reconfigure(buildGithubCmHighlight(theme)),
        ],
      });
    }, [theme]);

    // Replace the document only when a different document is loaded. Typing never flows back in
    // through `value`, so debounced parent state can never overwrite newer keystrokes.
    const loadedKeyRef = useRef(docKey);
    useEffect(() => {
      const view = viewRef.current;
      if (!view || loadedKeyRef.current === docKey) return;
      loadedKeyRef.current = docKey;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
      });
    }, [docKey, value]);

    return <div ref={containerRef} className="source-editor-container" />;
  },
);

SourceEditor.displayName = 'SourceEditor';
