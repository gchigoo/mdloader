import React, { useEffect, useMemo, useRef, useState } from 'react';
import { InputRule, Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';

const MathBlockNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const latex = String(node.attrs.latex ?? '');
  const [editing, setEditing] = useState(latex.trim() === '');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [editing]);

  const renderedHtml = useMemo(() => {
    const trimmed = latex.trim();
    if (!trimmed) {
      return '<span style="color: var(--gh-fg-subtle); font-size: 13px;">点击输入 LaTeX 块级公式 ($$ ... $$)</span>';
    }
    try {
      return katex.renderToString(trimmed, {
        displayMode: true,
        throwOnError: false,
        trust: false,
      });
    } catch (err) {
      return `<span style="color: var(--gh-danger-fg);">${String(err)}</span>`;
    }
  }, [latex]);

  return (
    <NodeViewWrapper className={`math-block-wrapper ${editing || selected ? 'editing' : ''}`}>
      <div
        className="math-block-render"
        contentEditable={false}
        onClick={() => setEditing((v) => !v)}
        title="点击编辑公式"
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      {(editing || selected) && (
        <div className="math-block-editor" contentEditable={false}>
          <textarea
            ref={textareaRef}
            className="math-block-textarea"
            value={latex}
            placeholder="例如：\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}"
            onChange={(e) => updateAttributes({ latex: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
                e.preventDefault();
                setEditing(false);
              }
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--gh-fg-muted)' }}>
            <span>Ctrl+Enter 或 Esc 完成编辑</span>
            <button type="button" className="code-action-btn" onClick={() => setEditing(false)}>
              完成
            </button>
          </div>
        </div>
      )}
    </NodeViewWrapper>
  );
};

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: '',
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'math-block' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockNodeView);
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$\s$/,
        handler: ({ range, chain }) => {
          chain().deleteRange(range).insertContent({ type: this.name, attrs: { latex: '' } }).run();
        },
      }),
    ];
  },
});

const InlineMathNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
  const latex = String(node.attrs.latex ?? '');
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const renderedHtml = useMemo(() => {
    const trimmed = latex.trim();
    if (!trimmed) {
      return '<span style="color: var(--gh-fg-subtle);"> $formula$ </span>';
    }
    try {
      return katex.renderToString(trimmed, {
        displayMode: false,
        throwOnError: false,
        trust: false,
      });
    } catch {
      return `<code>$${trimmed}$</code>`;
    }
  }, [latex]);

  return (
    <NodeViewWrapper as="span" className="inline-math-node" contentEditable={false}>
      <span
        onClick={(e) => {
          e.stopPropagation();
          setEditing((v) => !v);
        }}
        title="点击编辑行内公式"
        style={selected ? { outline: '1px solid var(--gh-accent-fg)', borderRadius: 3 } : undefined}
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      {editing && (
        <span className="inline-math-popover" onClick={(e) => e.stopPropagation()}>
          <input
            ref={inputRef}
            type="text"
            className="inline-math-input"
            value={latex}
            placeholder="E = mc^2"
            onChange={(e) => updateAttributes({ latex: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
              }
            }}
          />
          <button type="button" className="code-action-btn" onClick={() => setEditing(false)}>
            确定
          </button>
        </span>
      )}
    </NodeViewWrapper>
  );
};

export const InlineMath = Node.create({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: '',
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'inline-math' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InlineMathNodeView);
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(^|[^\\$\d])\$([^\s$\\](?:[^$\n]*[^\s$\\])?)\$$/,
        handler: ({ range, match, chain }) => {
          const prefix = match[1] ?? '';
          const latex = match[2]?.trim();
          if (!latex) return;
          const deleteFrom = range.from + prefix.length;
          chain()
            .deleteRange({ from: deleteFrom, to: range.to })
            .insertContent({ type: this.name, attrs: { latex } })
            .run();
        },
      }),
    ];
  },
});
