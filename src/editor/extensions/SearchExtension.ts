import { Extension, type Editor } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchPluginState {
  query: string;
  activeIndex: number;
  matches: SearchMatch[];
}

type SearchMetaAction =
  | { type: 'setQuery'; query: string }
  | { type: 'step'; delta: 1 | -1 }
  | { type: 'setActive'; index: number }
  | { type: 'clear' };

export const searchPluginKey = new PluginKey<SearchPluginState>('mdloaderSearch');

function findMatchesInDoc(doc: PmNode, query: string): SearchMatch[] {
  const needle = query.toLowerCase();
  if (!needle) return [];

  const matches: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const hay = node.text.toLowerCase();
    let offset = 0;
    while (offset <= hay.length - needle.length) {
      const idx = hay.indexOf(needle, offset);
      if (idx === -1) break;
      matches.push({ from: pos + idx, to: pos + idx + needle.length });
      offset = idx + Math.max(1, needle.length);
    }
  });
  return matches;
}

function scrollActiveMatchIntoView(): void {
  window.requestAnimationFrame(() => {
    const activeEl = document.querySelector('.pm-search-match-active');
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
}

export const SearchExtension = Extension.create({
  name: 'mdloaderSearch',

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: searchPluginKey,
        state: {
          init(): SearchPluginState {
            return { query: '', activeIndex: -1, matches: [] };
          },
          apply(tr, prev, _oldState, newState): SearchPluginState {
            const meta = tr.getMeta(searchPluginKey) as SearchMetaAction | undefined;
            if (meta?.type === 'clear') {
              return { query: '', activeIndex: -1, matches: [] };
            }
            if (meta?.type === 'setQuery') {
              const matches = findMatchesInDoc(newState.doc, meta.query);
              return {
                query: meta.query,
                matches,
                activeIndex: matches.length > 0 ? 0 : -1,
              };
            }
            if (meta?.type === 'step') {
              if (prev.matches.length === 0) return prev;
              const nextIndex =
                (prev.activeIndex + meta.delta + prev.matches.length) % prev.matches.length;
              return {
                ...prev,
                activeIndex: nextIndex,
              };
            }
            if (meta?.type === 'setActive') {
              if (prev.matches.length === 0) return prev;
              return {
                ...prev,
                activeIndex: Math.min(Math.max(meta.index, 0), prev.matches.length - 1),
              };
            }
            if (tr.docChanged && prev.query) {
              const matches = findMatchesInDoc(newState.doc, prev.query);
              const clamped =
                matches.length === 0
                  ? -1
                  : Math.min(Math.max(prev.activeIndex, 0), matches.length - 1);
              return {
                query: prev.query,
                matches,
                activeIndex: clamped,
              };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const pluginState = searchPluginKey.getState(state);
            if (!pluginState || pluginState.matches.length === 0) {
              return DecorationSet.empty;
            }
            const decos = pluginState.matches.map((m, idx) =>
              Decoration.inline(m.from, m.to, {
                class:
                  idx === pluginState.activeIndex
                    ? 'pm-search-match pm-search-match-active'
                    : 'pm-search-match',
              }),
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

export function getEditorSearchStats(editor: Editor | null): { total: number; current: number } {
  if (!editor) return { total: 0, current: 0 };
  const st = searchPluginKey.getState(editor.state);
  if (!st || st.matches.length === 0) return { total: 0, current: 0 };
  return { total: st.matches.length, current: st.activeIndex + 1 };
}

export function setEditorSearchQuery(
  editor: Editor | null,
  query: string,
): { total: number; current: number } {
  if (!editor) return { total: 0, current: 0 };
  const tr = editor.state.tr.setMeta(searchPluginKey, {
    type: 'setQuery',
    query,
  } satisfies SearchMetaAction);
  editor.view.dispatch(tr);
  scrollActiveMatchIntoView();
  return getEditorSearchStats(editor);
}

export function clearEditorSearch(editor: Editor | null): void {
  if (!editor) return;
  const tr = editor.state.tr.setMeta(searchPluginKey, {
    type: 'clear',
  } satisfies SearchMetaAction);
  editor.view.dispatch(tr);
}

export function stepEditorSearch(
  editor: Editor | null,
  delta: 1 | -1,
): { total: number; current: number } {
  if (!editor) return { total: 0, current: 0 };
  const tr = editor.state.tr.setMeta(searchPluginKey, {
    type: 'step',
    delta,
  } satisfies SearchMetaAction);
  editor.view.dispatch(tr);
  scrollActiveMatchIntoView();
  return getEditorSearchStats(editor);
}

export function setEditorSearchActive(
  editor: Editor | null,
  index: number,
): { total: number; current: number } {
  if (!editor) return { total: 0, current: 0 };
  const tr = editor.state.tr.setMeta(searchPluginKey, {
    type: 'setActive',
    index,
  } satisfies SearchMetaAction);
  editor.view.dispatch(tr);
  scrollActiveMatchIntoView();
  return getEditorSearchStats(editor);
}

export function replaceCurrentEditorMatch(
  editor: Editor | null,
  replacement: string,
): { total: number; current: number } {
  if (!editor) return { total: 0, current: 0 };
  const st = searchPluginKey.getState(editor.state);
  if (!st || st.matches.length === 0 || st.activeIndex < 0) {
    return { total: 0, current: 0 };
  }
  const match = st.matches[st.activeIndex];
  const tr = editor.state.tr.insertText(replacement, match.from, match.to);
  editor.view.dispatch(tr);
  scrollActiveMatchIntoView();
  return getEditorSearchStats(editor);
}

export function replaceAllEditorMatches(editor: Editor | null, replacement: string): number {
  if (!editor) return 0;
  const st = searchPluginKey.getState(editor.state);
  if (!st || st.matches.length === 0) return 0;
  const count = st.matches.length;
  const tr = editor.state.tr;
  for (let i = st.matches.length - 1; i >= 0; i -= 1) {
    const m = st.matches[i];
    tr.insertText(replacement, m.from, m.to);
  }
  editor.view.dispatch(tr);
  return count;
}
