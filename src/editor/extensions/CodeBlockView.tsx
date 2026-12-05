import React, { useEffect, useState } from 'react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { common, createLowlight } from 'lowlight';
import { Check, Code2, Copy, Eye } from 'lucide-react';
import { renderMermaidDiagram } from '../../markdown/mermaidLoader';
import type { ThemeMode } from '../../types';

export const lowlight = createLowlight(common);

const POPULAR_LANGUAGES = [
  'plaintext',
  'markdown',
  'rust',
  'typescript',
  'javascript',
  'python',
  'bash',
  'json',
  'yaml',
  'toml',
  'html',
  'css',
  'sql',
  'c',
  'cpp',
  'go',
  'java',
  'mermaid',
];

function getCurrentAppTheme(): ThemeMode {
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark') {
    return 'dark';
  }
  return 'light';
}

const CodeBlockNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected, editor }) => {
  const language = (node.attrs.language as string | null) ?? '';
  const isMermaid = language.trim().toLowerCase() === 'mermaid';
  const codeText = node.textContent;

  const [langDraft, setLangDraft] = useState(language);
  const [copied, setCopied] = useState(false);
  const [showMermaidSource, setShowMermaidSource] = useState(false);
  const [mermaidSvg, setMermaidSvg] = useState<string>('');
  const [mermaidError, setMermaidError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(getCurrentAppTheme);
  const effectiveShowSource = showMermaidSource || selected;

  useEffect(() => {
    setLangDraft(language);
  }, [language]);

  // Observe data-theme changes on <html> so Mermaid diagrams re-theme live
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(getCurrentAppTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isMermaid) {
      setMermaidSvg('');
      setMermaidError(null);
      return;
    }

    const trimmed = codeText.trim();
    if (!trimmed) {
      setMermaidSvg('');
      setMermaidError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const svg = await renderMermaidDiagram(theme, trimmed);
        if (!cancelled) {
          setMermaidSvg(svg);
          setMermaidError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setMermaidError(err instanceof Error ? err.message : String(err));
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isMermaid, codeText, theme]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const commitLanguage = (value: string) => {
    const next = value.trim() || null;
    const current = (node.attrs.language as string | null) || null;
    if (next === current) return;
    updateAttributes({ language: next });
  };

  return (
    <NodeViewWrapper className="code-block-wrapper">
      <div className="code-block-toolbar" contentEditable={false}>
        <input
          type="text"
          className="code-lang-input"
          list="mdloader-code-langs"
          value={langDraft}
          placeholder="语言 (如 rust / mermaid)"
          onChange={(e) => {
            setLangDraft(e.target.value);
            commitLanguage(e.target.value);
          }}
          onBlur={(e) => commitLanguage(e.target.value)}
        />
        <datalist id="mdloader-code-langs">
          {POPULAR_LANGUAGES.map((lang) => (
            <option key={lang} value={lang} />
          ))}
        </datalist>

        <div className="code-toolbar-actions">
          {isMermaid && (
            <button
              type="button"
              className="code-action-btn"
              onClick={() => {
                if (effectiveShowSource) {
                  setShowMermaidSource(false);
                  if (selected) editor.commands.blur();
                } else {
                  setShowMermaidSource(true);
                }
              }}
              title={effectiveShowSource ? '隐藏 Mermaid 源码' : '编辑 Mermaid 源码'}
            >
              {effectiveShowSource ? <Eye size={13} /> : <Code2 size={13} />}
              <span>{effectiveShowSource ? '仅看图表' : '编辑源码'}</span>
            </button>
          )}
          <button
            type="button"
            className="code-action-btn"
            onClick={handleCopy}
            title="复制代码"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? '已复制' : '复制'}</span>
          </button>
        </div>
      </div>

      {isMermaid && (
        <div contentEditable={false}>
          {mermaidError ? (
            <div className="mermaid-error-box">Mermaid 语法错误：{mermaidError}</div>
          ) : mermaidSvg ? (
            <div
              className="mermaid-preview-box"
              onClick={() => {
                if (!showMermaidSource) setShowMermaidSource(true);
              }}
              title="点击可展开 Mermaid 源码编辑"
              dangerouslySetInnerHTML={{ __html: mermaidSvg }}
            />
          ) : (
            <div className="mermaid-preview-box" style={{ color: 'var(--gh-fg-muted)' }}>
              空 Mermaid 图表 — 点击右上角「编辑源码」输入流程图语法
            </div>
          )}
        </div>
      )}

      <pre className={isMermaid && !effectiveShowSource ? 'mermaid-source-hidden' : undefined}>
        <NodeViewContent<'code'> as="code" />
      </pre>
    </NodeViewWrapper>
  );
};

export const TyporaCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView, { selectedOnTextSelection: true });
  },
}).configure({
  lowlight,
  defaultLanguage: null,
});
