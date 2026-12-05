import githubLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import githubDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import hljsLightCss from 'highlight.js/styles/github.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.css?raw';
import katexCss from 'katex/dist/katex.min.css?raw';
import type { ThemeMode } from '../types';

function upsertStyleElement(id: string, cssText: string): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById(id) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = id;
    document.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== cssText) {
    styleEl.textContent = cssText;
  }
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;

  const mdCss = theme === 'dark' ? githubDarkCss : githubLightCss;
  const hljsCss = theme === 'dark' ? hljsDarkCss : hljsLightCss;

  upsertStyleElement('gh-markdown-theme', mdCss);
  upsertStyleElement('gh-hljs-theme', hljsCss);
}

export function getThemeExportBundle(theme: ThemeMode): {
  markdownCss: string;
  hljsCss: string;
  katexCss: string;
} {
  return {
    markdownCss: theme === 'dark' ? githubDarkCss : githubLightCss,
    hljsCss: theme === 'dark' ? hljsDarkCss : hljsLightCss,
    katexCss,
  };
}
