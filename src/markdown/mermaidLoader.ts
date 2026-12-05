import type { ThemeMode } from '../types';

type MermaidApi = typeof import('mermaid')['default'];

let mermaidPromise: Promise<MermaidApi> | null = null;
let initializedTheme: ThemeMode | null = null;
let renderCounter = 0;

const mermaidSvgCache = new Map<string, string>();

function makeCacheKey(theme: ThemeMode, code: string): string {
  return `${theme}:${code.trim()}`;
}

export function getCachedMermaidSvg(theme: ThemeMode, code: string): string | undefined {
  return mermaidSvgCache.get(makeCacheKey(theme, code));
}

async function getMermaid(theme: ThemeMode): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((m) => m.default);
  }
  const mermaid = await mermaidPromise;
  if (initializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
    });
    initializedTheme = theme;
  }
  return mermaid;
}

export async function renderMermaidDiagram(theme: ThemeMode, code: string): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed) return '';

  const key = makeCacheKey(theme, trimmed);
  const cached = mermaidSvgCache.get(key);
  if (cached) return cached;

  const mermaid = await getMermaid(theme);
  renderCounter += 1;
  const renderId = `mdloader_mermaid_${renderCounter}`;

  try {
    const { svg } = await mermaid.render(renderId, trimmed);
    mermaidSvgCache.set(key, svg);
    return svg;
  } finally {
    if (typeof document !== 'undefined') {
      document.getElementById(renderId)?.remove();
      document.getElementById(`d${renderId}`)?.remove();
    }
  }
}
