import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema, type JSONContent } from '@tiptap/core';
import type { Node as PmNode, Schema } from '@tiptap/pm/model';
import { createEditorExtensions } from '../../editor/extensions';
import { buildBlockIndex, buildSaveContent } from '../../editor/blockIndex';
import {
  computeDocStats,
  editorPlainText,
  extractOutlineFromMarkdown,
  extractOutlineFromPmDoc,
} from '../stats';
import { exportStandaloneHtml } from '../htmlExporter';
import type { ParsedDoc } from '../../types';

const FIXTURES = join(__dirname, 'fixtures');
const parsed: ParsedDoc = JSON.parse(readFileSync(join(FIXTURES, 'all-nodes.parsed.json'), 'utf8'));
const schema: Schema = getSchema(createEditorExtensions({ getBaseDir: () => null }));

function load(json: JSONContent): PmNode {
  const node = schema.nodeFromJSON(json);
  node.check(); // throws if the content violates the TipTap schema
  return node;
}

describe('Rust parser output vs TipTap schema', () => {
  it('produces a document that is valid in the editor schema', () => {
    expect(() => load(parsed.doc)).not.toThrow();
  });

  it('keeps every block type the Markdown contained', () => {
    const types = new Set<string>();
    load(parsed.doc).descendants((n) => {
      types.add(n.type.name);
    });
    for (const t of [
      'rawBlock', 'heading', 'paragraph', 'image', 'inlineMath', 'rawInline', 'hardBreak',
      'githubAlert', 'blockquote', 'orderedList', 'taskList', 'bulletList', 'codeBlock',
      'mathBlock', 'table', 'tableHeader', 'tableCell', 'horizontalRule',
    ]) {
      expect(types.has(t), `missing ${t}`).toBe(true);
    }
  });

  it('TipTap-normalised JSON matches the committed fixture used by the Rust tests', () => {
    // The Rust test suite formats this file back to Markdown, closing the round trip.
    const normalised = JSON.stringify(load(parsed.doc).toJSON(), null, 2);
    const fixturePath = join(FIXTURES, 'all-nodes.tiptap.json');
    if (process.env.UPDATE_FIXTURES) writeFileSync(fixturePath, normalised);
    expect(normalised).toBe(readFileSync(fixturePath, 'utf8'));
  });
});

describe('block index / save payload', () => {
  it('sends untouched blocks as source refs', () => {
    const doc = load(parsed.doc);
    const index = buildBlockIndex(doc, parsed);
    expect(index).not.toBeNull();
    const content = buildSaveContent(doc, index);
    if (!('blocks' in content)) throw new Error('expected blocks');
    expect(content.docId).toBe(parsed.docId);
    expect(content.blocks.every((b) => 'ref' in b)).toBe(true);
    // The mixed task/plain list is two editor blocks but one source block -> one ref.
    const uniqueRefs = new Set(parsed.blockRefs.filter((r) => r !== null));
    expect(content.blocks.length).toBe(uniqueRefs.size);
  });

  it('sends only edited blocks as JSON', () => {
    const doc = load(parsed.doc);
    const index = buildBlockIndex(doc, parsed);
    // Replace the first heading with an edited copy (as a transaction would).
    let headingIndex = -1;
    doc.forEach((child, _offset, i) => {
      if (headingIndex < 0 && child.type.name === 'heading') headingIndex = i;
    });
    const editedHeading = schema.nodes.heading.create({ level: 2 }, schema.text('Edited'));
    const edited = doc.copy(doc.content.replaceChild(headingIndex, editedHeading));
    const content = buildSaveContent(edited, index);
    if (!('blocks' in content)) throw new Error('expected blocks');
    const nodes = content.blocks.filter((b) => 'node' in b);
    expect(nodes).toHaveLength(1);
    expect((nodes[0] as { node: JSONContent }).node.content?.[0].text).toBe('Edited');
  });

  it('re-generates a multi-block group when one of its blocks changes', () => {
    const doc = load(parsed.doc);
    const index = buildBlockIndex(doc, parsed);
    let taskIndex = -1;
    doc.forEach((child, _offset, i) => {
      if (child.type.name === 'taskList' && taskIndex < 0 && child.childCount === 1) taskIndex = i;
    });
    const taskList = doc.child(taskIndex);
    const toggled = taskList.copy(
      taskList.content.replaceChild(0, taskList.child(0).type.create({ checked: true }, taskList.child(0).content)),
    );
    const edited = doc.copy(doc.content.replaceChild(taskIndex, toggled));
    const content = buildSaveContent(edited, index);
    if (!('blocks' in content)) throw new Error('expected blocks');
    const nodeTypes = content.blocks.filter((b) => 'node' in b).map((b) => (b as { node: JSONContent }).node.type);
    expect(nodeTypes).toEqual(['taskList', 'bulletList']);
  });

  it('falls back to full content without an index', () => {
    const doc = load(parsed.doc);
    const content = buildSaveContent(doc, null);
    if (!('blocks' in content)) throw new Error('expected blocks');
    expect(content.docId).toBeNull();
    expect(content.blocks.every((b) => 'node' in b)).toBe(true);
  });
});

describe('stats and outline', () => {
  it('counts CJK characters and English words', () => {
    const stats = computeDocStats('你好世界 hello world\n第二行');
    expect(stats.words).toBe(9);
    expect(stats.lines).toBe(2);
  });

  it('counts rendered text, not Markdown syntax', () => {
    const doc = load({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'bold', marks: [{ type: 'bold' }] }],
        },
      ],
    });
    expect(editorPlainText(doc)).toBe('Title\nbold');
  });

  it('extracts nested headings in document order (matching the DOM)', () => {
    const doc = load({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Top' }] },
        {
          type: 'blockquote',
          content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Quoted' }] }],
        },
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'After' }] },
      ],
    });
    expect(extractOutlineFromPmDoc(doc).map((h) => h.text)).toEqual(['Top', 'Quoted', 'After']);
  });

  it('extracts source line numbers and ignores fenced code', () => {
    const md = ['# Top Title', '', '```bash', '# comment', '```', '', '## Second'].join('\n');
    expect(extractOutlineFromMarkdown(md)).toEqual([
      { id: 'heading-0', level: 1, text: 'Top Title', index: 0, line: 1 },
      { id: 'heading-1', level: 2, text: 'Second', index: 1, line: 7 },
    ]);
  });
});

describe('standalone HTML export', () => {
  it('renders alerts, math, raw HTML, embedded KaTeX fonts and skips front matter', async () => {
    const html = await exportStandaloneHtml({ title: 'Fixture', doc: parsed.doc, theme: 'dark' });
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('markdown-alert-warning');
    expect(html).toContain('Custom title');
    expect(html).toContain('katex');
    expect(html).toContain('@font-face');
    expect(html).toContain(';base64,');
    expect(html).not.toContain('url(fonts/');
    expect(html).toContain('@page');
    expect(html).toContain('<div align="center">html</div>');
    expect(html).toContain('<kbd>');
    expect(html).not.toContain('title: Fixture');
  });

  it('omits KaTeX font CSS when document contains no math', async () => {
    const html = await exportStandaloneHtml({
      title: 'NoMath',
      theme: 'light',
      doc: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Plain text' }] }],
      },
    });
    expect(html).not.toContain('KaTeX_Main');
  });

  it('embeds resolved local images and sanitizes dangerous URLs', async () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'image', attrs: { rawSrc: './pic.png', src: './pic.png', alt: 'local' } },
            { type: 'image', attrs: { rawSrc: 'javascript:alert(1)', src: 'javascript:alert(1)', alt: 'xss' } },
            {
              type: 'text',
              text: 'bad link',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(2)' } }],
            },
          ],
        },
        {
          type: 'rawBlock',
          attrs: { kind: 'html', src: '<p><img src="./pic.png" alt="html-img" /></p>' },
        },
      ],
    };

    const html = await exportStandaloneHtml({
      title: 'Media',
      theme: 'light',
      doc,
      resolveImageSrc: async (raw) => (raw === './pic.png' ? 'data:image/png;base64,AAAA' : null),
    });
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('href="#"');
  });
});
