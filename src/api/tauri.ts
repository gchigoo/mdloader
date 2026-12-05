import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type {
  AppConfig,
  BlockInput,
  FileData,
  FolderTreePayload,
  InitialStatePayload,
  OpenedDocument,
  ParsedDoc,
  SaveContent,
  SavedFile,
  SaveMeta,
  SearchResponse,
} from '../types';

export const CONFLICT_PREFIX = 'CONFLICT';
export const STALE_DOC_ERROR = 'STALE_DOC';

export function isConflictError(err: unknown): boolean {
  return String(err).startsWith(CONFLICT_PREFIX);
}

export function isStaleDocError(err: unknown): boolean {
  return String(err).includes(STALE_DOC_ERROR);
}

export const tauriApi = {
  getInitialState(fallbackMarkdown: string): Promise<InitialStatePayload> {
    return invoke<InitialStatePayload>('get_initial_state', { fallbackMarkdown });
  },

  openFileDialog(): Promise<OpenedDocument | null> {
    return invoke<OpenedDocument | null>('open_file_dialog');
  },

  openDocument(path: string): Promise<OpenedDocument> {
    return invoke<OpenedDocument>('open_document', { path });
  },

  parseMarkdown(text: string): Promise<ParsedDoc> {
    return invoke<ParsedDoc>('parse_markdown', { text });
  },

  serializeDocument(docId: number | null, blocks: BlockInput[]): Promise<string> {
    return invoke<string>('serialize_document', { docId, blocks });
  },

  releaseDocument(docId: number): void {
    invoke('release_document', { docId }).catch(() => {});
  },

  saveDocument(path: string, content: SaveContent, meta: SaveMeta): Promise<SavedFile> {
    return invoke<SavedFile>('save_document', { path, content, meta });
  },

  saveDocumentAs(
    content: SaveContent,
    meta: SaveMeta,
    defaultName?: string,
    defaultDir?: string | null,
  ): Promise<SavedFile | null> {
    return invoke<SavedFile | null>('save_document_as', {
      content,
      meta,
      defaultName: defaultName ?? null,
      defaultDir: defaultDir ?? null,
    });
  },

  statFile(path: string): Promise<number | null> {
    return invoke<number | null>('stat_file', { path });
  },

  watchFile(path: string | null): void {
    invoke('watch_file', { path }).catch(() => {});
  },

  openFolderDialog(): Promise<FolderTreePayload | null> {
    return invoke<FolderTreePayload | null>('open_folder_dialog');
  },

  openFolderPath(folderPath: string): Promise<FolderTreePayload> {
    return invoke<FolderTreePayload>('open_folder_path', { folderPath });
  },

  loadFolderTree(folderPath: string): Promise<FolderTreePayload> {
    return invoke<FolderTreePayload>('load_folder_tree', { folderPath });
  },

  createMarkdownFile(folderPath: string, fileName: string): Promise<FileData> {
    return invoke<FileData>('create_markdown_file', { folderPath, fileName });
  },

  deleteMarkdownFile(path: string): Promise<void> {
    return invoke<void>('delete_markdown_file', { path });
  },

  renameMarkdownFile(path: string, newName: string): Promise<FileData> {
    return invoke<FileData>('rename_markdown_file', { path, newName });
  },

  searchInFolder(root: string, query: string, caseSensitive: boolean): Promise<SearchResponse> {
    return invoke<SearchResponse>('search_in_folder', { root, query, caseSensitive });
  },

  cancelSearch(): void {
    invoke('cancel_search').catch(() => {});
  },

  exportHtmlDialog(
    htmlContent: string,
    defaultName?: string,
    defaultDir?: string | null,
  ): Promise<string | null> {
    return invoke<string | null>('export_html_dialog', {
      htmlContent,
      defaultName: defaultName ?? null,
      defaultDir: defaultDir ?? null,
    });
  },

  async resolveImageDisplaySrc(baseDir: string | null, rawSrc: string): Promise<string> {
    const trimmed = rawSrc.trim();
    if (!trimmed) return '';
    if (/^(https?:|data:|blob:|asset:)/i.test(trimmed)) {
      return trimmed;
    }
    const resolved = await invoke<string>('resolve_local_path', {
      baseDir,
      rawSrc: trimmed,
    });
    if (/^(https?:|data:|blob:|asset:)/i.test(resolved)) {
      return resolved;
    }
    return convertFileSrc(resolved);
  },

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>('open_external_url', { url });
  },

  updateUiPreferences(
    theme: string,
    sidebarOpen: boolean,
    sidebarTab: string,
  ): Promise<AppConfig> {
    return invoke<AppConfig>('update_ui_preferences', {
      theme,
      sidebarOpen,
      sidebarTab,
    });
  },

  pickImageDialog(baseDir: string | null): Promise<string | null> {
    return invoke<string | null>('pick_image_dialog', { baseDir });
  },

  inlineLocalImage(baseDir: string | null, rawSrc: string): Promise<string | null> {
    return invoke<string | null>('inline_local_image', { baseDir, rawSrc });
  },

  setWindowTitle(title: string): Promise<void> {
    return invoke<void>('set_window_title', { title });
  },

  pickPdfSavePath(defaultName?: string, defaultDir?: string | null): Promise<string | null> {
    return invoke<string | null>('pick_pdf_save_path', {
      defaultName: defaultName ?? null,
      defaultDir: defaultDir ?? null,
    });
  },

  exportWebviewPdf(path: string): Promise<void> {
    return invoke<void>('export_webview_pdf', { path });
  },

  onOpenPathRequest(handler: (payload: { path: string; isDir: boolean }) => void): Promise<UnlistenFn> {
    return listen<{ path: string; isDir: boolean }>('open-path-request', (event) => {
      handler(event.payload);
    });
  },

  onFsChanged(handler: (paths: string[]) => void): Promise<UnlistenFn> {
    return listen<{ paths: string[] }>('fs-changed', (event) => {
      handler(event.payload.paths);
    });
  },

  onFileDrop(handler: (paths: string[]) => void): Promise<UnlistenFn> {
    const webview = getCurrentWebviewWindow();
    return webview.onDragDropEvent((event) => {
      if (event.payload.type === 'drop' && event.payload.paths.length > 0) {
        handler(event.payload.paths);
      }
    });
  },

  /** `handler` resolves to true when the window may close. */
  onCloseRequested(handler: () => Promise<boolean>): Promise<UnlistenFn> {
    const win = getCurrentWindow();
    return win.onCloseRequested(async (event) => {
      event.preventDefault();
      const allowClose = await handler();
      if (allowClose) {
        await win.destroy();
      }
    });
  },
};

/**
 * Register an async Tauri listener from a React effect without leaking it when the effect is
 * cleaned up before registration resolves.
 */
export function subscribe(register: () => Promise<UnlistenFn>): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  register()
    .then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}
