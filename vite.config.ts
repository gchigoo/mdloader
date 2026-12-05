import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Core packages that are always needed together are grouped; everything else (CodeMirror language
// modes, Mermaid diagram types) is left to Rollup so it stays lazily loaded.
const GROUPS: Array<[string, RegExp]> = [
  ['vendor-react', /node_modules[\\/](react|react-dom|scheduler)[\\/]/],
  ['vendor-tiptap', /node_modules[\\/](@tiptap|prosemirror-[a-z-]+|orderedmap|rope-sequence|w3c-keyname)[\\/]/],
  ['vendor-highlight', /node_modules[\\/](highlight\.js|lowlight)[\\/]/],
  ['vendor-katex', /node_modules[\\/]katex[\\/](?!dist[\\/]fonts[\\/])/],
  [
    'vendor-codemirror',
    /node_modules[\\/](@codemirror[\\/](state|view|language|commands|search|autocomplete|lint|lang-markdown)|@lezer[\\/](common|highlight|lr|markdown)|codemirror)[\\/]/,
  ],
];

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          for (const [name, pattern] of GROUPS) {
            if (pattern.test(id)) return name;
          }
          return undefined;
        },
      },
    },
  },
});
