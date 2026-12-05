import type { Node as PmNode } from '@tiptap/pm/model';
import type { DocStats, OutlineItem } from '../types';

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
const LATIN_WORD_RE = /[A-Za-z0-9_'-]+/g;

export function computeDocStats(text: string): DocStats {
  const characters = text.length;
  const charactersNoSpaces = text.replace(/\s/g, '').length;
  const lines = text.length === 0 ? 1 : text.split(/\r?\n/).length;

  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = text.replace(CJK_CHAR_RE, ' ');
  const latinMatches = withoutCjk.match(LATIN_WORD_RE);
  const latinCount = latinMatches ? latinMatches.length : 0;

  const words = cjkCount + latinCount;
  const readingMinutes = Math.max(1, Math.ceil(words / 250));

  return { words, characters, charactersNoSpaces, lines, readingMinutes };
}

/** Rendered text of the editor document (what Typora counts), one block per line. */
export function editorPlainText(doc: PmNode): string {
  return doc.textBetween(0, doc.content.size, '\n', '\n');
}

/**
 * Headings anywhere in the editor document, in document order. This matches the order of
 * `h1..h6` elements in the editor DOM, which the outline uses for scrolling.
 */
export function extractOutlineFromPmDoc(doc: PmNode): OutlineItem[] {
  const items: OutlineItem[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'heading') {
      const index = items.length;
      items.push({
        id: `heading-${index}`,
        level: Math.min(Math.max(Number(node.attrs.level ?? 1), 1), 6),
        text: node.textContent.trim() || '(空标题)',
        index,
      });
      return false;
    }
    // Code / math / raw blocks never contain headings.
    return !node.isTextblock && !node.isAtom;
  });
  return items;
}

/** ATX headings in Markdown source with 1-based line numbers (fenced code is skipped). */
export function extractOutlineFromMarkdown(markdown: string): OutlineItem[] {
  const lines = markdown.split(/\r?\n/);
  const items: OutlineItem[] = [];
  let inFence: { char: string; len: number } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = { char: marker[0], len: marker.length };
      } else if (inFence.char === marker[0] && marker.length >= inFence.len) {
        inFence = null;
      }
      continue;
    }
    if (inFence) continue;

    const headingMatch = line.match(/^\s{0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      const index = items.length;
      items.push({
        id: `heading-${index}`,
        level: headingMatch[1].length,
        text: headingMatch[2].trim() || '(空标题)',
        index,
        line: i + 1,
      });
    }
  }
  return items;
}
