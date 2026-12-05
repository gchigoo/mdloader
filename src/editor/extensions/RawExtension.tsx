import React, { useEffect, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';

const RAW_BLOCK_LABELS: Record<string, string> = {
  frontMatter: 'YAML Front Matter',
  html: 'HTML',
  footnote: '脚注',
  definitions: '链接定义',
  markdown: 'Markdown 源码',
};

/**
 * Source that the editor cannot represent structurally (front matter, HTML blocks, footnote
 * definitions, link reference definitions...). Shown and edited as raw text, saved verbatim.
 */
const RawBlockView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const kind = String(node.attrs.kind ?? 'markdown');
  const src = String(node.attrs.src ?? '');
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editing && textareaRef.current) {
      const el = textareaRef.current;
      el.focus();
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [editing]);

  return (
    <NodeViewWrapper
      className={`raw-block raw-block-${kind} ${selected ? 'selected' : ''}`}
      contentEditable={false}
    >
      <div className="raw-block-label">{RAW_BLOCK_LABELS[kind] ?? kind}</div>
      {editing ? (
        <textarea
          ref={textareaRef}
          className="raw-block-textarea"
          value={src}
          spellCheck={false}
          onChange={(e) => {
            updateAttributes({ src: e.target.value });
            e.target.style.height = 'auto';
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
      ) : (
        <pre className="raw-block-source" onClick={() => setEditing(true)} title="点击编辑源码">
          {src || ' '}
        </pre>
      )}
    </NodeViewWrapper>
  );
};

export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      kind: { default: 'markdown' },
      src: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="raw-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'raw-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawBlockView);
  },
});

/** Inline source kept verbatim: footnote references, unknown inline HTML, `$$…$$` inline math. */
const RawInlineView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const src = String(node.attrs.src ?? '');
  const [editing, setEditing] = useState(false);
  const isFootnote = /^\[\^[^\]]+\]$/.test(src);

  return (
    <NodeViewWrapper
      as="span"
      className={`raw-inline ${isFootnote ? 'raw-inline-footnote' : ''} ${selected ? 'selected' : ''}`}
      contentEditable={false}
    >
      {editing ? (
        <input
          className="raw-inline-input"
          autoFocus
          value={src}
          size={Math.max(4, src.length)}
          onChange={(e) => updateAttributes({ src: e.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
      ) : (
        <span onClick={() => setEditing(true)} title="点击编辑源码">
          {isFootnote ? <sup>{src.slice(2, -1)}</sup> : src}
        </span>
      )}
    </NodeViewWrapper>
  );
};

export const RawInline = Node.create({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: '' },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="raw-inline"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'raw-inline' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawInlineView);
  },
});
