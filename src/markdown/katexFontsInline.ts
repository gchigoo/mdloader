const fontModules = import.meta.glob('../../node_modules/katex/dist/fonts/*.woff2', {
  query: '?inline',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const KATEX_FONT_DATA_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(fontModules).map(([filePath, dataUrl]) => {
    const name = filePath.split(/[\\/]/).pop() ?? filePath;
    return [name, dataUrl];
  }),
);
