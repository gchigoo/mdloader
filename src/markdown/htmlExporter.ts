import katex from 'katex';
import type { JSONContent } from '@tiptap/core';
import { lowlight } from '../editor/extensions/CodeBlockView';
import { getThemeExportBundle } from '../styles/themeManager';
import { getCachedMermaidSvg, renderMermaidDiagram } from './mermaidLoader';
import type { GithubAlertType, ThemeMode } from '../types';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function hastToHtml(nodes: HastNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return escapeHtml(node.value ?? '');
      if (node.type === 'element') {
        const cls = node.properties?.className?.join(' ');
        const classAttr = cls ? ` class="${escapeHtml(cls)}"` : '';
        const children = hastToHtml(node.children ?? []);
        return `<${node.tagName}${classAttr}>${children}</${node.tagName}>`;
      }
      return '';
    })
    .join('');
}

function renderAlertIconSvg(type: GithubAlertType): string {
  switch (type) {
    case 'TIP':
      return '<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"></path></svg>';
    case 'IMPORTANT':
      return '<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>';
    case 'WARNING':
      return '<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z"></path></svg>';
    case 'CAUTION':
      return '<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>';
    case 'NOTE':
    default:
      return '<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"></path></svg>';
  }
}

function sanitizeUrl(raw: string, fallback = ''): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  // eslint-disable-next-line no-control-regex
  const compact = trimmed.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
  if (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    compact.startsWith('data:text/html')
  ) {
    return fallback;
  }
  return trimmed;
}

function docHasMath(node: JSONContent): boolean {
  if (node.type === 'inlineMath' || node.type === 'mathBlock') return true;
  return (node.content ?? []).some(docHasMath);
}

const HTML_IMG_SRC_RE = /<img\b([^>]*?)\bsrc=(["'])([^"']+)\2/gi;

function collectImageSources(node: JSONContent, out: Set<string>): void {
  if (node.type === 'image') {
    const raw = String(node.attrs?.rawSrc || node.attrs?.src || '').trim();
    if (raw) out.add(raw);
  } else if (node.type === 'rawBlock' && String(node.attrs?.kind ?? '') === 'html') {
    const src = String(node.attrs?.src ?? '');
    for (const match of src.matchAll(HTML_IMG_SRC_RE)) {
      const val = match[3]?.trim();
      if (val) out.add(val);
    }
  } else if (node.type === 'rawInline') {
    const src = String(node.attrs?.src ?? '');
    if (src.startsWith('<')) {
      for (const match of src.matchAll(HTML_IMG_SRC_RE)) {
        const val = match[3]?.trim();
        if (val) out.add(val);
      }
    }
  }
  for (const child of node.content ?? []) {
    collectImageSources(child, out);
  }
}

function rewriteHtmlImages(html: string, resolvedImages: Map<string, string>): string {
  return html.replace(
    HTML_IMG_SRC_RE,
    (full, prefix: string, quote: string, src: string) => {
      const trimmed = src.trim();
      const safe = sanitizeUrl(resolvedImages.get(trimmed) ?? trimmed, '');
      if (!safe) return full.replace(/\bsrc=(["'])[^"']*\1/i, 'src=""');
      return `<img${prefix}src=${quote}${escapeHtml(safe)}${quote}`;
    },
  );
}

function renderInlineToHtml(
  nodes: JSONContent[] | undefined,
  resolvedImages: Map<string, string>,
): string {
  if (!nodes) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '<br />';
      if (node.type === 'rawInline') {
        const src = String(node.attrs?.src ?? '');
        const footnote = src.match(/^\[\^([^\]]+)\]$/);
        if (footnote) return `<sup>${escapeHtml(footnote[1])}</sup>`;
        // Inline HTML from the Markdown source is rendered as HTML, like GitHub does.
        return src.startsWith('<') ? rewriteHtmlImages(src, resolvedImages) : escapeHtml(src);
      }
      if (node.type === 'inlineMath') {
        const latex = String(node.attrs?.latex ?? '');
        try {
          return katex.renderToString(latex, { throwOnError: false, displayMode: false, trust: false });
        } catch {
          return `<code>${escapeHtml(latex)}</code>`;
        }
      }
      if (node.type === 'image') {
        const rawSrc = String(node.attrs?.rawSrc || node.attrs?.src || '').trim();
        const safeSrc = escapeHtml(sanitizeUrl(resolvedImages.get(rawSrc) ?? rawSrc, ''));
        const alt = escapeHtml(String(node.attrs?.alt ?? ''));
        const title = node.attrs?.title ? ` title="${escapeHtml(String(node.attrs.title))}"` : '';
        return `<img src="${safeSrc}" alt="${alt}"${title} />`;
      }
      if (node.type !== 'text') {
        return node.content ? renderInlineToHtml(node.content, resolvedImages) : '';
      }

      let html = escapeHtml(node.text ?? '');
      for (const mark of node.marks ?? []) {
        switch (mark.type) {
          case 'code':
            html = `<code>${html}</code>`;
            break;
          case 'bold':
            html = `<strong>${html}</strong>`;
            break;
          case 'italic':
            html = `<em>${html}</em>`;
            break;
          case 'strike':
            html = `<del>${html}</del>`;
            break;
          case 'underline':
            html = `<u>${html}</u>`;
            break;
          case 'link': {
            const href = escapeHtml(sanitizeUrl(String(mark.attrs?.href ?? ''), '#'));
            const title = mark.attrs?.title ? ` title="${escapeHtml(String(mark.attrs.title))}"` : '';
            html = `<a href="${href}"${title}>${html}</a>`;
            break;
          }
        }
      }
      return html;
    })
    .join('');
}

async function renderBlockToHtml(
  node: JSONContent,
  theme: ThemeMode,
  mermaidSvgs: Map<string, string>,
  resolvedImages: Map<string, string>,
): Promise<string> {
  switch (node.type) {
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return `<h${level}>${renderInlineToHtml(node.content, resolvedImages)}</h${level}>`;
    }
    case 'paragraph': {
      return `<p>${renderInlineToHtml(node.content, resolvedImages)}</p>`;
    }
    case 'blockquote': {
      const inner = (
        await Promise.all((node.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
      ).join('\n');
      return `<blockquote>\n${inner}\n</blockquote>`;
    }
    case 'githubAlert': {
      const alertType = (String(node.attrs?.alertType ?? 'NOTE').toUpperCase() as GithubAlertType);
      const lower = alertType.toLowerCase();
      const label = node.attrs?.title
        ? escapeHtml(String(node.attrs.title))
        : alertType.charAt(0) + alertType.slice(1).toLowerCase();
      const inner = (
        await Promise.all((node.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
      ).join('\n');
      return `<div class="markdown-alert markdown-alert-${lower}">
<p class="markdown-alert-title">${renderAlertIconSvg(alertType)}<span>${label}</span></p>
${inner}
</div>`;
    }
    case 'codeBlock': {
      const lang = String(node.attrs?.language ?? '').trim();
      const code = (node.content ?? []).map((c) => c.text ?? '').join('');
      if (lang.toLowerCase() === 'mermaid') {
        let renderedSvg = mermaidSvgs.get(code.trim()) ?? getCachedMermaidSvg(theme, code);
        if (!renderedSvg && typeof document !== 'undefined') {
          try {
            renderedSvg = await renderMermaidDiagram(theme, code);
          } catch {
            renderedSvg = undefined;
          }
        }
        if (renderedSvg) {
          return `<div class="mermaid-export">${renderedSvg}</div>`;
        }
      }
      if (lang && lowlight.registered(lang)) {
        const tree = lowlight.highlight(lang, code);
        const inner = hastToHtml(tree.children as unknown as HastNode[]);
        return `<pre><code class="hljs language-${escapeHtml(lang)}">${inner}</code></pre>`;
      }
      return `<pre><code class="hljs">${escapeHtml(code)}</code></pre>`;
    }
    case 'mathBlock': {
      const latex = String(node.attrs?.latex ?? '');
      try {
        return `<div class="math-block-export">${katex.renderToString(latex, { throwOnError: false, displayMode: true, trust: false })}</div>`;
      } catch {
        return `<pre><code>${escapeHtml(latex)}</code></pre>`;
      }
    }
    case 'bulletList': {
      const items = await Promise.all(
        (node.content ?? []).map(async (item) => {
          const inner = (
            await Promise.all((item.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
          ).join('\n');
          return `<li>${inner}</li>`;
        }),
      );
      return `<ul>\n${items.join('\n')}\n</ul>`;
    }
    case 'orderedList': {
      const start = Number(node.attrs?.start ?? 1);
      const startAttr = start !== 1 ? ` start="${start}"` : '';
      const items = await Promise.all(
        (node.content ?? []).map(async (item) => {
          const inner = (
            await Promise.all((item.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
          ).join('\n');
          return `<li>${inner}</li>`;
        }),
      );
      return `<ol${startAttr}>\n${items.join('\n')}\n</ol>`;
    }
    case 'taskList': {
      const items = await Promise.all(
        (node.content ?? []).map(async (item) => {
          const checked = item.attrs?.checked ? ' checked disabled' : ' disabled';
          const inner = (
            await Promise.all((item.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
          ).join('\n');
          return `<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox"${checked} /> ${inner}</li>`;
        }),
      );
      return `<ul class="contains-task-list">\n${items.join('\n')}\n</ul>`;
    }
    case 'table': {
      const rows = node.content ?? [];
      const rowHtml = rows
        .map((row, rIdx) => {
          const cells = (row.content ?? [])
            .map((cell) => {
              const tag = rIdx === 0 ? 'th' : 'td';
              const align = cell.attrs?.textAlign ? ` style="text-align:${escapeHtml(String(cell.attrs.textAlign))}"` : '';
              const inner = (cell.content ?? [])
                .map((c) => renderInlineToHtml(c.content, resolvedImages))
                .join('<br />');
              return `<${tag}${align}>${inner}</${tag}>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('\n');
      return `<table>\n${rowHtml}\n</table>`;
    }
    case 'horizontalRule': {
      return '<hr />';
    }
    case 'rawBlock': {
      const kind = String(node.attrs?.kind ?? 'markdown');
      const src = String(node.attrs?.src ?? '');
      if (kind === 'html') return rewriteHtmlImages(src, resolvedImages);
      if (kind === 'frontMatter' || kind === 'definitions') return '';
      if (kind === 'footnote') return `<div class="footnote-def">${escapeHtml(src)}</div>`;
      return `<p>${escapeHtml(src)}</p>`;
    }
    default: {
      return (
        await Promise.all((node.content ?? []).map((c) => renderBlockToHtml(c, theme, mermaidSvgs, resolvedImages)))
      ).join('\n');
    }
  }
}

export async function exportStandaloneHtml(options: {
  title: string;
  doc: JSONContent;
  theme: ThemeMode;
  mermaidSvgs?: Map<string, string>;
  resolveImageSrc?: (rawSrc: string) => Promise<string | null>;
}): Promise<string> {
  const { title, doc, theme, mermaidSvgs = new Map(), resolveImageSrc } = options;
  const { markdownCss, hljsCss, katexCss } = getThemeExportBundle(theme);

  const resolvedImages = new Map<string, string>();
  if (resolveImageSrc) {
    const rawSources = new Set<string>();
    collectImageSources(doc, rawSources);
    await Promise.all(
      Array.from(rawSources).map(async (raw) => {
        try {
          const resolved = await resolveImageSrc(raw);
          if (resolved) resolvedImages.set(raw, resolved);
        } catch {
          // Leave original src unchanged if local image cannot be read
        }
      }),
    );
  }

  let offlineKatexCss = '';
  if (docHasMath(doc)) {
    const { KATEX_FONT_DATA_URLS } = await import('./katexFontsInline');
    offlineKatexCss = katexCss.replace(
      /src:\s*url\(["']?fonts\/(KaTeX_[A-Za-z0-9_-]+\.woff2)["']?\)\s*format\(["']woff2["']\)(?:\s*,\s*url\([^)]+\)\s*format\([^)]+\))*/g,
      (_match, fontFile: string) => {
        const dataUrl = KATEX_FONT_DATA_URLS[fontFile];
        return dataUrl ? `src:url("${dataUrl}") format("woff2")` : '';
      },
    );
  }

  const bodyHtml = (
    await Promise.all((doc.content ?? []).map((b) => renderBlockToHtml(b, theme, mermaidSvgs, resolvedImages)))
  ).join('\n');
  const bg = theme === 'dark' ? '#0d1117' : '#ffffff';
  const fg = theme === 'dark' ? '#f0f6fc' : '#1f2328';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${theme}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<style>
${markdownCss}
${hljsCss}
${offlineKatexCss}
body {
  margin: 0;
  padding: 40px 24px 80px;
  background: ${bg};
  color: ${fg};
}
.markdown-body {
  box-sizing: border-box;
  min-width: 200px;
  max-width: 880px;
  margin: 0 auto;
}
.markdown-body .markdown-alert-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.mermaid-export {
  display: flex;
  justify-content: center;
  margin: 16px 0;
}
.math-block-export {
  overflow-x: auto;
  padding: 8px 0;
  text-align: center;
}
@page {
  margin: 0;
}
@media print {
  body {
    padding: 15mm 18mm;
  }
}
</style>
</head>
<body>
<article class="markdown-body">
${bodyHtml}
</article>
</body>
</html>
`;
}
