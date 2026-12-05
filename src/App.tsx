import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/core';
import type { Editor } from '@tiptap/react';
import { isConflictError, isStaleDocError, subscribe, tauriApi } from './api/tauri';
import { FindBar, type FindJumpRequest } from './components/FindBar';
import { PromptModal, type ModalState } from './components/PromptModal';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { TitleBar, type TitleBarActions } from './components/TitleBar';
import {
  buildBlockIndex,
  buildFullSaveContent,
  buildSaveContent,
  type BlockIndex,
} from './editor/blockIndex';
import type { SourceEditorHandle } from './editor/SourceEditor';
import { EDITOR_HEADING_SELECTOR, TyporaEditor } from './editor/TyporaEditor';
import {
  computeDocStats,
  editorPlainText,
  extractOutlineFromMarkdown,
  extractOutlineFromPmDoc,
} from './markdown/stats';
import WELCOME_MARKDOWN from './markdown/welcomeDoc.md?raw';
import { applyTheme } from './styles/themeManager';
import type {
  DocStats,
  FileData,
  FolderTreePayload,
  GithubAlertType,
  LineEnding,
  OpenedDocument,
  OutlineItem,
  ParsedDoc,
  SaveContent,
  SavedFile,
  SearchMatch,
  SidebarTab,
  ThemeMode,
} from './types';

const LazySourceEditor = React.lazy(() =>
  import('./editor/SourceEditor').then((m) => ({ default: m.SourceEditor })),
);

const SUPPORTED_MD_EXT_RE = /\.(md|markdown|mdown|mkd|txt)$/i;
const DERIVED_DEBOUNCE_MS = 250;
const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };
const EMPTY_STATS: DocStats = { words: 0, characters: 0, charactersNoSpaces: 0, lines: 1, readingMinutes: 1 };

/** The file behind the current document and how to write it back. */
interface DocFile {
  path: string | null;
  name: string;
  dir: string | null;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  mtimeMs: number | null;
}

const UNTITLED: DocFile = {
  path: null,
  name: 'Untitled.md',
  dir: null,
  encoding: 'UTF-8',
  hasBom: false,
  lineEnding: 'lf',
  mtimeMs: null,
};

function fileFromData(f: FileData | SavedFile): DocFile {
  return {
    path: f.path,
    name: f.name,
    dir: f.dir || null,
    encoding: f.encoding,
    hasBom: f.hasBom,
    lineEnding: f.lineEnding,
    mtimeMs: f.mtimeMs,
  };
}

function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase();
  return norm(a) === norm(b);
}

function waitFrames(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(() => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }, ms);
  });
}

function setDocumentPrintTheme(mode: ThemeMode): void {
  applyTheme(mode);
  document.querySelector('.markdown-body')?.setAttribute('data-theme', mode);
}

/** Keep a ref in sync with the latest value, for async callbacks registered once. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('outline');
  const [sourceMode, setSourceMode] = useState<boolean>(false);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [findJump, setFindJump] = useState<FindJumpRequest | null>(null);

  const [file, setFile] = useState<DocFile>(UNTITLED);
  const [isDirty, setIsDirty] = useState<boolean>(false);

  // WYSIWYG document (initial content for the editor) and source-mode document.
  const [editorDoc, setEditorDoc] = useState<JSONContent>(EMPTY_DOC);
  const [docKey, setDocKey] = useState<string>('init-0');
  const [sourceDoc, setSourceDoc] = useState<{ text: string; key: string }>({ text: '', key: 'src-0' });

  const [stats, setStats] = useState<DocStats>(EMPTY_STATS);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [folderTree, setFolderTree] = useState<FolderTreePayload | null>(null);
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number>(-1);
  const [modal, setModal] = useState<ModalState>({ type: 'none' });
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [editorInstance, setEditorInstance] = useState<Editor | null>(null);

  const editorRef = useRef<Editor | null>(null);
  const sourceEditorRef = useRef<SourceEditorHandle | null>(null);
  const sourceTextRef = useRef<string>('');
  const docCounterRef = useRef<number>(1);
  const derivedTimerRef = useRef<number | null>(null);
  const editVersionRef = useRef<number>(0);
  const modeSwitchingRef = useRef<boolean>(false);

  // Rust document bookkeeping: which parse produced the editor content, and the block index.
  const parsedByKeyRef = useRef<Map<string, ParsedDoc | null>>(new Map());
  const currentDocIdRef = useRef<number | null>(null);
  const blockIndexRef = useRef<BlockIndex | null>(null);
  const pendingJumpRef = useRef<Omit<FindJumpRequest, 'nonce'> | null>(null);

  const fileRef = useLatest(file);
  const isDirtyRef = useLatest(isDirty);
  const sourceModeRef = useLatest(sourceMode);
  const folderTreeRef = useLatest(folderTree);
  const themeRef = useLatest(theme);

  const nextKey = useCallback((prefix: string) => {
    docCounterRef.current += 1;
    return `${prefix}-${docCounterRef.current}`;
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const persistUiPrefs = useCallback(
    (nextTheme: ThemeMode, nextOpen: boolean, nextTab: SidebarTab) => {
      tauriApi.updateUiPreferences(nextTheme, nextOpen, nextTab).catch(() => {});
    },
    [],
  );

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    // Keep document.title empty so browser print headers never stamp "mdloader".
    document.title = '';
    const prefix = isDirty ? '● ' : '';
    tauriApi.setWindowTitle(`${prefix}${file.name} — mdloader`).catch(() => {});
  }, [file.name, isDirty]);

  // -------------------------------------------------------------------------------------------
  // Derived data (stats / outline) — computed from editor state, debounced, never per keystroke
  // -------------------------------------------------------------------------------------------

  const recomputeDerived = useCallback(() => {
    derivedTimerRef.current = null;
    if (sourceModeRef.current) {
      const text = sourceTextRef.current;
      setStats(computeDocStats(text));
      setOutline(extractOutlineFromMarkdown(text));
      return;
    }
    const ed = editorRef.current;
    if (!ed) return;
    const doc = ed.state.doc;
    setStats(computeDocStats(editorPlainText(doc)));
    setOutline(extractOutlineFromPmDoc(doc));
  }, [sourceModeRef]);

  const scheduleDerived = useCallback(() => {
    if (derivedTimerRef.current !== null) window.clearTimeout(derivedTimerRef.current);
    derivedTimerRef.current = window.setTimeout(recomputeDerived, DERIVED_DEBOUNCE_MS);
  }, [recomputeDerived]);

  useEffect(
    () => () => {
      if (derivedTimerRef.current !== null) window.clearTimeout(derivedTimerRef.current);
    },
    [],
  );

  // -------------------------------------------------------------------------------------------
  // Loading documents
  // -------------------------------------------------------------------------------------------

  const releaseCurrentDoc = useCallback(() => {
    if (currentDocIdRef.current !== null) {
      tauriApi.releaseDocument(currentDocIdRef.current);
      currentDocIdRef.current = null;
    }
    blockIndexRef.current = null;
  }, []);

  /** Load Rust-parsed content into the WYSIWYG editor. */
  const loadParsed = useCallback(
    (parsed: ParsedDoc | null, prefix: string) => {
      releaseCurrentDoc();
      const key = nextKey(prefix);
      parsedByKeyRef.current.clear();
      parsedByKeyRef.current.set(key, parsed);
      currentDocIdRef.current = parsed?.docId ?? null;
      setEditorDoc(parsed?.doc ?? EMPTY_DOC);
      setDocKey(key);
    },
    [nextKey, releaseCurrentDoc],
  );

  const loadSourceText = useCallback(
    (text: string) => {
      sourceTextRef.current = text;
      setSourceDoc({ text, key: nextKey('src') });
      scheduleDerived();
    },
    [nextKey, scheduleDerived],
  );

  const handleContentLoaded = useCallback(
    (editor: Editor, key: string) => {
      const parsed = parsedByKeyRef.current.get(key) ?? null;
      blockIndexRef.current = parsed ? buildBlockIndex(editor.state.doc, parsed) : null;
      recomputeDerived();
      const jump = pendingJumpRef.current;
      if (jump) {
        pendingJumpRef.current = null;
        setFindOpen(true);
        setFindJump({ ...jump, nonce: Date.now() });
      }
    },
    [recomputeDerived],
  );

  const applyOpened = useCallback(
    (opened: OpenedDocument) => {
      setFile(fileFromData(opened.file));
      setIsDirty(false);
      editVersionRef.current += 1;
      if (sourceModeRef.current) {
        tauriApi.releaseDocument(opened.parsed.docId);
        loadSourceText(opened.file.content);
      } else {
        loadParsed(opened.parsed, 'file');
      }
      setRecentFiles((prev) =>
        [opened.file.path, ...prev.filter((p) => !samePath(p, opened.file.path))].slice(0, 15),
      );
    },
    [loadParsed, loadSourceText, sourceModeRef],
  );

  const resetToUntitled = useCallback(() => {
    setFile({ ...UNTITLED, dir: folderTreeRef.current?.rootPath ?? null });
    setIsDirty(false);
    editVersionRef.current += 1;
    tauriApi.watchFile(null);
    if (sourceModeRef.current) {
      loadSourceText('');
    } else {
      loadParsed(null, 'new');
    }
  }, [folderTreeRef, loadParsed, loadSourceText, sourceModeRef]);

  // Startup: config, CLI file or welcome document, last folder — one IPC round trip.
  useEffect(() => {
    let mounted = true;
    tauriApi
      .getInitialState(WELCOME_MARKDOWN)
      .then((payload) => {
        if (!mounted) return;
        const cfg = payload.config;
        const nextTheme: ThemeMode = cfg.theme === 'dark' ? 'dark' : 'light';
        setTheme(nextTheme);
        setSidebarOpen(cfg.sidebarOpen);
        setSidebarTab(cfg.sidebarTab === 'files' || cfg.sidebarTab === 'search' ? cfg.sidebarTab : 'outline');
        setRecentFiles(cfg.recentFiles ?? []);
        setFolderTree(payload.folderTree ?? null);
        if (payload.initialFile) setFile(fileFromData(payload.initialFile));
        loadParsed(payload.parsed, 'init');
      })
      .catch((err) => showToast(`初始化失败: ${String(err)}`));
    return () => {
      mounted = false;
    };
  }, [loadParsed, showToast]);

  // -------------------------------------------------------------------------------------------
  // Serialising & saving (Rust does the Markdown generation)
  // -------------------------------------------------------------------------------------------

  /** Run an operation with the current save payload, retrying with full content if Rust lost the source. */
  const withSaveContent = useCallback(
    async <T,>(run: (content: SaveContent) => Promise<T>): Promise<T> => {
      if (sourceModeRef.current) {
        return run({ markdown: sourceTextRef.current });
      }
      const ed = editorRef.current;
      if (!ed) return run({ markdown: '' });
      try {
        return await run(buildSaveContent(ed.state.doc, blockIndexRef.current));
      } catch (err) {
        if (!isStaleDocError(err)) throw err;
        blockIndexRef.current = null;
        return run(buildFullSaveContent(ed.state.doc));
      }
    },
    [sourceModeRef],
  );

  const getCurrentMarkdown = useCallback(
    () =>
      withSaveContent((content) =>
        'markdown' in content
          ? Promise.resolve(content.markdown)
          : tauriApi.serializeDocument(content.docId, content.blocks),
      ),
    [withSaveContent],
  );

  const applySaved = useCallback(
    (saved: SavedFile, versionAtStart: number) => {
      setFile(fileFromData(saved));
      // Only clear the dirty flag if nothing was typed while saving.
      if (editVersionRef.current === versionAtStart) setIsDirty(false);
      setRecentFiles((prev) => [saved.path, ...prev.filter((p) => !samePath(p, saved.path))].slice(0, 15));
      showToast(saved.warning ? `已保存 ${saved.name}（${saved.warning}）` : `已保存 ${saved.name}`);
    },
    [showToast],
  );

  const handleSaveAs = useCallback(async (): Promise<boolean> => {
    const f = fileRef.current;
    const version = editVersionRef.current;
    try {
      const saved = await withSaveContent((content) =>
        tauriApi.saveDocumentAs(
          content,
          { encoding: f.encoding, hasBom: f.hasBom, lineEnding: f.lineEnding },
          f.name,
          f.dir ?? folderTreeRef.current?.rootPath ?? null,
        ),
      );
      if (!saved) return false;
      applySaved(saved, version);
      return true;
    } catch (err) {
      showToast(`另存为失败: ${String(err)}`);
      return false;
    }
  }, [applySaved, fileRef, folderTreeRef, showToast, withSaveContent]);

  const reloadFromDisk = useCallback(async () => {
    const path = fileRef.current.path;
    if (!path) return;
    try {
      applyOpened(await tauriApi.openDocument(path));
    } catch (err) {
      showToast(`重新加载失败: ${String(err)}`);
    }
  }, [applyOpened, fileRef, showToast]);

  const handleSave = useCallback(
    async (force = false): Promise<boolean> => {
      const f = fileRef.current;
      if (!f.path) return handleSaveAs();
      const path = f.path;
      const version = editVersionRef.current;
      try {
        const saved = await withSaveContent((content) =>
          tauriApi.saveDocument(path, content, {
            encoding: f.encoding,
            hasBom: f.hasBom,
            lineEnding: f.lineEnding,
            expectedMtimeMs: f.mtimeMs,
            force,
          }),
        );
        applySaved(saved, version);
        return true;
      } catch (err) {
        if (isConflictError(err)) {
          return new Promise<boolean>((resolve) => {
            setModal({
              type: 'conflict',
              fileName: f.name,
              onOverwrite: async () => resolve(await handleSaveRef.current(true)),
              onReload: async () => {
                await reloadFromDisk();
                resolve(false);
              },
            });
          });
        }
        showToast(`保存失败: ${String(err)}`);
        return false;
      }
    },
    [applySaved, fileRef, handleSaveAs, reloadFromDisk, showToast, withSaveContent],
  );
  const handleSaveRef = useLatest(handleSave);

  const confirmDiscardOrSave = useCallback(
    (proceed: () => void) => {
      if (!isDirtyRef.current) {
        proceed();
        return;
      }
      setModal({
        type: 'unsaved',
        fileName: fileRef.current.name,
        onSave: async () => {
          if (await handleSaveRef.current()) proceed();
        },
        onDiscard: () => proceed(),
        onCancel: () => {},
      });
    },
    [fileRef, handleSaveRef, isDirtyRef],
  );

  // Close guard: registered once, reads the latest state through refs (no listener leaks).
  useEffect(
    () =>
      subscribe(() =>
        tauriApi.onCloseRequested(() => {
          if (!isDirtyRef.current) return Promise.resolve(true);
          return new Promise<boolean>((resolve) => {
            setModal({
              type: 'unsaved',
              fileName: fileRef.current.name,
              onSave: async () => resolve(await handleSaveRef.current()),
              onDiscard: () => resolve(true),
              onCancel: () => resolve(false),
            });
          });
        }),
      ),
    [fileRef, handleSaveRef, isDirtyRef],
  );

  // -------------------------------------------------------------------------------------------
  // Files & folders
  // -------------------------------------------------------------------------------------------

  const handleNewFile = useCallback(() => {
    confirmDiscardOrSave(resetToUntitled);
  }, [confirmDiscardOrSave, resetToUntitled]);

  const handleOpenFile = useCallback(() => {
    confirmDiscardOrSave(async () => {
      try {
        const opened = await tauriApi.openFileDialog();
        if (opened) applyOpened(opened);
      } catch (err) {
        showToast(`打开失败: ${String(err)}`);
      }
    });
  }, [applyOpened, confirmDiscardOrSave, showToast]);

  const openPath = useCallback(
    (targetPath: string, afterOpen?: () => void) => {
      if (samePath(targetPath, fileRef.current.path)) {
        afterOpen?.();
        return;
      }
      confirmDiscardOrSave(async () => {
        try {
          applyOpened(await tauriApi.openDocument(targetPath));
          afterOpen?.();
        } catch (err) {
          showToast(`打开失败: ${String(err)}`);
        }
      });
    },
    [applyOpened, confirmDiscardOrSave, fileRef, showToast],
  );

  const handleOpenFileByPath = useCallback((targetPath: string) => openPath(targetPath), [openPath]);

  const showFolder = useCallback(
    (tree: FolderTreePayload) => {
      setFolderTree(tree);
      setSidebarOpen(true);
      setSidebarTab('files');
      persistUiPrefs(theme, true, 'files');
    },
    [persistUiPrefs, theme],
  );

  const handleOpenFolder = useCallback(async () => {
    try {
      const tree = await tauriApi.openFolderDialog();
      if (tree) showFolder(tree);
    } catch (err) {
      showToast(`打开文件夹失败: ${String(err)}`);
    }
  }, [showFolder, showToast]);

  // External changes: refresh the tree, and reload / warn about the open file.
  useEffect(
    () =>
      subscribe(() =>
        tauriApi.onFsChanged(async (paths) => {
          const tree = folderTreeRef.current;
          if (tree) {
            tauriApi.loadFolderTree(tree.rootPath).then(setFolderTree).catch(() => {});
          }
          const current = fileRef.current;
          if (!current.path || !paths.some((p) => samePath(p, current.path))) return;
          const mtime = await tauriApi.statFile(current.path).catch(() => null);
          if (mtime === null) {
            showToast('当前文件已在外部被删除或移动');
            return;
          }
          if (mtime === current.mtimeMs) return;
          if (!isDirtyRef.current) {
            await reloadFromDisk();
            showToast('文件已在外部修改，已自动重新加载');
          } else {
            showToast('文件已在外部修改，保存时将提示如何处理');
          }
        }),
      ),
    [fileRef, folderTreeRef, isDirtyRef, reloadFromDisk, showToast],
  );

  // Drag & drop a Markdown file or a folder onto the window.
  useEffect(
    () =>
      subscribe(() =>
        tauriApi.onFileDrop(async (paths) => {
          const first = paths[0];
          if (!first) return;
          if (SUPPORTED_MD_EXT_RE.test(first)) {
            openPath(first);
            return;
          }
          try {
            showFolder(await tauriApi.openFolderPath(first));
          } catch {
            showToast('请拖入 Markdown 文件 (.md/.markdown/.txt) 或文件夹');
          }
        }),
      ),
    [openPath, showFolder, showToast],
  );

  // Second instance forwarded a file or folder path to open.
  useEffect(
    () =>
      subscribe(() =>
        tauriApi.onOpenPathRequest(({ path, isDir }) => {
          if (isDir) {
            tauriApi
              .openFolderPath(path)
              .then(showFolder)
              .catch((err) => showToast(`打开文件夹失败: ${String(err)}`));
          } else {
            openPath(path);
          }
        }),
      ),
    [openPath, showFolder, showToast],
  );

  const refreshTree = useCallback(async () => {
    const tree = folderTreeRef.current;
    if (tree) setFolderTree(await tauriApi.loadFolderTree(tree.rootPath));
  }, [folderTreeRef]);

  const handleCreateNewFileInFolder = useCallback(
    (targetDir?: string) => {
      const baseFolder = targetDir ?? folderTreeRef.current?.rootPath;
      if (!baseFolder) return;
      setModal({
        type: 'newFile',
        onConfirm: async (name) => {
          try {
            const created = await tauriApi.createMarkdownFile(baseFolder, name);
            await refreshTree();
            openPath(created.path);
          } catch (err) {
            showToast(`创建失败: ${String(err)}`);
          }
        },
      });
    },
    [folderTreeRef, openPath, refreshTree, showToast],
  );

  const handleRenameFile = useCallback(
    (targetPath: string, currentName: string) => {
      setModal({
        type: 'renameFile',
        currentName,
        onConfirm: async (newName) => {
          try {
            const renamed = await tauriApi.renameMarkdownFile(targetPath, newName);
            await refreshTree();
            if (samePath(fileRef.current.path, targetPath)) {
              setFile((prev) => ({ ...prev, path: renamed.path, name: renamed.name, dir: renamed.dir, mtimeMs: renamed.mtimeMs }));
              tauriApi.watchFile(renamed.path);
            }
            showToast(`已重命名为 ${renamed.name}`);
          } catch (err) {
            showToast(`重命名失败: ${String(err)}`);
          }
        },
      });
    },
    [fileRef, refreshTree, showToast],
  );

  const handleDeleteFile = useCallback(
    (targetPath: string, targetName: string) => {
      setModal({
        type: 'deleteFile',
        fileName: targetName,
        onConfirm: async () => {
          try {
            await tauriApi.deleteMarkdownFile(targetPath);
            await refreshTree();
            if (samePath(fileRef.current.path, targetPath)) resetToUntitled();
            showToast(`已将 ${targetName} 移入回收站`);
          } catch (err) {
            showToast(`删除失败: ${String(err)}`);
          }
        },
      });
    },
    [fileRef, refreshTree, resetToUntitled, showToast],
  );

  const handleOpenSearchMatch = useCallback(
    (path: string, query: string, match: SearchMatch) => {
      const jump = { query, occurrence: match.occurrence, line: match.line };
      if (samePath(path, fileRef.current.path)) {
        setFindOpen(true);
        setFindJump({ ...jump, nonce: Date.now() });
        return;
      }
      openPath(path, () => {
        if (sourceModeRef.current) {
          // Source editor content is replaced synchronously on the next commit.
          window.setTimeout(() => {
            setFindOpen(true);
            setFindJump({ ...jump, nonce: Date.now() });
          }, 0);
        } else {
          pendingJumpRef.current = jump;
        }
      });
    },
    [fileRef, openPath, sourceModeRef],
  );

  // -------------------------------------------------------------------------------------------
  // Modes, export, print
  // -------------------------------------------------------------------------------------------

  const handleToggleSourceMode = useCallback(async () => {
    if (modeSwitchingRef.current) return;
    modeSwitchingRef.current = true;
    try {
      if (!sourceModeRef.current) {
        const md = await getCurrentMarkdown();
        releaseCurrentDoc();
        loadSourceText(md);
        setSourceMode(true);
      } else {
        const parsed = await tauriApi.parseMarkdown(sourceTextRef.current);
        loadParsed(parsed, 'wysiwyg');
        setSourceMode(false);
      }
    } catch (err) {
      showToast(`切换模式失败: ${String(err)}`);
    } finally {
      modeSwitchingRef.current = false;
    }
  }, [getCurrentMarkdown, loadParsed, loadSourceText, releaseCurrentDoc, showToast, sourceModeRef]);

  const handleExportHtml = useCallback(async () => {
    try {
      let doc: JSONContent;
      if (sourceModeRef.current) {
        const parsed = await tauriApi.parseMarkdown(sourceTextRef.current);
        tauriApi.releaseDocument(parsed.docId);
        doc = parsed.doc;
      } else {
        doc = editorRef.current?.getJSON() ?? editorDoc;
      }
      const htmlTitle = fileRef.current.name.replace(SUPPORTED_MD_EXT_RE, '');
      const baseDir = fileRef.current.dir;
      const { exportStandaloneHtml } = await import('./markdown/htmlExporter');
      const html = await exportStandaloneHtml({
        title: htmlTitle,
        doc,
        theme,
        resolveImageSrc: (src) => tauriApi.inlineLocalImage(baseDir, src),
      });
      const outPath = await tauriApi.exportHtmlDialog(html, `${htmlTitle}.html`, baseDir);
      if (outPath) showToast(`已导出 HTML: ${outPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      showToast(`导出 HTML 失败: ${String(err)}`);
    }
  }, [editorDoc, fileRef, showToast, sourceModeRef, theme]);

  const handleExportPdf = useCallback(async () => {
    const pdfTitle = fileRef.current.name.replace(SUPPORTED_MD_EXT_RE, '') || 'Untitled';
    let outPath: string | null = null;
    try {
      outPath = await tauriApi.pickPdfSavePath(`${pdfTitle}.pdf`, fileRef.current.dir);
    } catch (err) {
      showToast(`选择保存路径失败: ${String(err)}`);
      return;
    }
    if (!outPath) return;

    document.getElementById('mdloader-browser-print')?.remove();
    const prevTheme = themeRef.current;
    try {
      if (sourceModeRef.current) {
        await handleToggleSourceMode();
        await waitFrames(500);
      }
      if (prevTheme === 'dark') {
        setDocumentPrintTheme('light');
        await waitFrames(260);
      }
      await tauriApi.exportWebviewPdf(outPath);
      showToast(`已导出 PDF: ${outPath.split(/[\\/]/).pop()}`);
    } catch (err) {
      showToast(`导出 PDF 失败: ${String(err)}`);
    } finally {
      if (prevTheme === 'dark') {
        setDocumentPrintTheme('dark');
      }
    }
  }, [fileRef, handleToggleSourceMode, showToast, sourceModeRef, themeRef]);

  const handlePrintPdf = useCallback(async () => {
    if (sourceModeRef.current) {
      await handleToggleSourceMode();
      await waitFrames(500);
    }
    document.title = '';
    document.getElementById('mdloader-browser-print')?.remove();

    const styleEl = document.createElement('style');
    styleEl.id = 'mdloader-browser-print';
    // Setting @page margin to 0 suppresses Chromium/WebView2 date, title, URL and page number headers/footers.
    styleEl.textContent =
      '@page { margin: 0 !important; } @media print { .markdown-page-wrapper { padding: 15mm 18mm !important; } }';
    document.head.appendChild(styleEl);

    const prevTheme = themeRef.current;
    if (prevTheme === 'dark') {
      setDocumentPrintTheme('light');
      await waitFrames(180);
    }

    const cleanup = () => {
      styleEl.remove();
      if (prevTheme === 'dark') {
        setDocumentPrintTheme('dark');
      }
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
  }, [handleToggleSourceMode, sourceModeRef, themeRef]);

  const handleSetTheme = useCallback(
    (nextTheme: ThemeMode) => {
      setTheme(nextTheme);
      persistUiPrefs(nextTheme, sidebarOpen, sidebarTab);
    },
    [persistUiPrefs, sidebarOpen, sidebarTab],
  );

  const handleToggleSidebar = useCallback(() => {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    persistUiPrefs(theme, next, sidebarTab);
  }, [persistUiPrefs, sidebarOpen, sidebarTab, theme]);

  const handleSidebarTabChange = useCallback(
    (tab: SidebarTab) => {
      setSidebarTab(tab);
      persistUiPrefs(theme, sidebarOpen, tab);
    },
    [persistUiPrefs, sidebarOpen, theme],
  );

  const openFolderSearch = useCallback(() => {
    setSidebarOpen(true);
    setSidebarTab('search');
    persistUiPrefs(theme, true, 'search');
  }, [persistUiPrefs, theme]);

  // Hot path: just flag dirty and schedule derived data. No JSON, no Markdown.
  const handleDocChange = useCallback(() => {
    editVersionRef.current += 1;
    if (!isDirtyRef.current) setIsDirty(true);
    scheduleDerived();
  }, [isDirtyRef, scheduleDerived]);

  const handleSourceChange = useCallback(
    (text: string) => {
      sourceTextRef.current = text;
      editVersionRef.current += 1;
      if (!isDirtyRef.current) setIsDirty(true);
      scheduleDerived();
    },
    [isDirtyRef, scheduleDerived],
  );

  const handleEditorReady = useCallback((ed: Editor | null) => {
    editorRef.current = ed;
    setEditorInstance(ed);
  }, []);

  const handleSelectHeading = useCallback(
    (item: OutlineItem) => {
      if (sourceModeRef.current) {
        if (item.line) sourceEditorRef.current?.scrollToLine(item.line);
        return;
      }
      const target = document.querySelectorAll(EDITOR_HEADING_SELECTOR).item(item.index);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setActiveHeadingIndex(item.index);
      }
    },
    [sourceModeRef],
  );

  const actions: TitleBarActions = useMemo(
    () => ({
      onNewFile: handleNewFile,
      onOpenFile: handleOpenFile,
      onOpenFolder: () => void handleOpenFolder(),
      onOpenRecentFile: handleOpenFileByPath,
      onSave: () => void handleSave(),
      onSaveAs: () => void handleSaveAs(),
      onExportHtml: () => void handleExportHtml(),
      onExportPdf: () => void handleExportPdf(),
      onPrintPdf: () => void handlePrintPdf(),
      onUndo: () => editorRef.current?.chain().focus().undo().run(),
      onRedo: () => editorRef.current?.chain().focus().redo().run(),
      onFind: () => setFindOpen(true),
      onCopyMarkdown: () => {
        getCurrentMarkdown()
          .then((md) => navigator.clipboard.writeText(md))
          .then(() => showToast('已复制全文 Markdown'))
          .catch((err) => showToast(`复制失败: ${String(err)}`));
      },
      onHeading: (level: number) => {
        editorRef.current
          ?.chain()
          .focus()
          .toggleHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 })
          .run();
      },
      onParagraph: () => editorRef.current?.chain().focus().setParagraph().run(),
      onInsertTable: () =>
        editorRef.current?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      onInsertCodeBlock: () => editorRef.current?.chain().focus().toggleCodeBlock().run(),
      onInsertMermaid: () =>
        editorRef.current
          ?.chain()
          .focus()
          .insertContent({
            type: 'codeBlock',
            attrs: { language: 'mermaid' },
            content: [{ type: 'text', text: 'flowchart LR\n    A[开始] --> B[结束]' }],
          })
          .run(),
      onInsertMathBlock: () =>
        editorRef.current?.chain().focus().insertContent({ type: 'mathBlock', attrs: { latex: '' } }).run(),
      onInsertAlert: (alertType: GithubAlertType) =>
        editorRef.current
          ?.chain()
          .focus()
          .insertContent({ type: 'githubAlert', attrs: { alertType }, content: [{ type: 'paragraph' }] })
          .run(),
      onToggleBlockquote: () => editorRef.current?.chain().focus().toggleBlockquote().run(),
      onToggleBulletList: () => editorRef.current?.chain().focus().toggleBulletList().run(),
      onToggleOrderedList: () => editorRef.current?.chain().focus().toggleOrderedList().run(),
      onToggleTaskList: () => editorRef.current?.chain().focus().toggleTaskList().run(),
      onInsertHorizontalRule: () => editorRef.current?.chain().focus().setHorizontalRule().run(),
      onToggleBold: () => editorRef.current?.chain().focus().toggleBold().run(),
      onToggleItalic: () => editorRef.current?.chain().focus().toggleItalic().run(),
      onToggleUnderline: () => editorRef.current?.chain().focus().toggleUnderline().run(),
      onToggleStrike: () => editorRef.current?.chain().focus().toggleStrike().run(),
      onToggleCode: () => editorRef.current?.chain().focus().toggleMark('code').run(),
      onInsertInlineMath: () =>
        editorRef.current?.chain().focus().insertContent({ type: 'inlineMath', attrs: { latex: 'E=mc^2' } }).run(),
      onInsertLink: () => {
        const ed = editorRef.current;
        if (!ed) return;
        setModal({
          type: 'link',
          initialUrl: String(ed.getAttributes('link').href ?? ''),
          onConfirm: (url) => {
            if (!url) ed.chain().focus().extendMarkRange('link').unsetLink().run();
            else ed.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
          },
        });
      },
      onInsertImage: () => {
        const ed = editorRef.current;
        if (!ed) return;
        setModal({
          type: 'image',
          baseDir: fileRef.current.dir,
          onConfirm: (src, alt) => {
            ed.chain().focus().insertContent({ type: 'image', attrs: { src, rawSrc: src, alt } }).run();
          },
        });
      },
      onClearFormat: () => editorRef.current?.chain().focus().unsetAllMarks().run(),
      onToggleSidebar: handleToggleSidebar,
      onToggleSourceMode: () => void handleToggleSourceMode(),
      onSetTheme: handleSetTheme,
    }),
    [
      fileRef,
      getCurrentMarkdown,
      handleExportHtml,
      handleExportPdf,
      handleNewFile,
      handleOpenFile,
      handleOpenFileByPath,
      handleOpenFolder,
      handlePrintPdf,
      handleSave,
      handleSaveAs,
      handleSetTheme,
      handleToggleSidebar,
      handleToggleSourceMode,
      showToast,
    ],
  );

  // Global Typora keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === 'F5' || (mod && key === 'r')) {
        e.preventDefault();
        return;
      }

      if (mod && e.shiftKey && key === 'l') {
        e.preventDefault();
        actions.onToggleSidebar();
        return;
      }
      if (mod && e.shiftKey && key === 'f') {
        e.preventDefault();
        openFolderSearch();
        return;
      }
      if (mod && !e.shiftKey && e.key === '/') {
        e.preventDefault();
        actions.onToggleSourceMode();
        return;
      }
      if (mod && !e.shiftKey && key === 'n') {
        e.preventDefault();
        actions.onNewFile();
        return;
      }
      if (mod && e.shiftKey && key === 'o') {
        e.preventDefault();
        actions.onOpenFolder();
        return;
      }
      if (mod && !e.shiftKey && key === 'o') {
        e.preventDefault();
        actions.onOpenFile();
        return;
      }
      if (mod && e.shiftKey && key === 's') {
        e.preventDefault();
        actions.onSaveAs();
        return;
      }
      if (mod && !e.shiftKey && key === 's') {
        e.preventDefault();
        actions.onSave();
        return;
      }
      if (mod && e.shiftKey && key === 'e') {
        e.preventDefault();
        actions.onExportHtml();
        return;
      }
      if (mod && e.shiftKey && key === 'p') {
        e.preventDefault();
        actions.onExportPdf();
        return;
      }
      if (mod && !e.shiftKey && key === 'p') {
        e.preventDefault();
        actions.onPrintPdf();
        return;
      }
      if (mod && !e.shiftKey && key === 'f') {
        e.preventDefault();
        setFindOpen(true);
        return;
      }

      if (sourceMode) return;

      if (mod && !e.shiftKey && ['1', '2', '3', '4', '5', '6'].includes(key)) {
        e.preventDefault();
        actions.onHeading(Number(key));
        return;
      }
      if (mod && !e.shiftKey && key === '0') {
        e.preventDefault();
        actions.onParagraph();
        return;
      }
      if (mod && !e.shiftKey && key === 'k') {
        e.preventDefault();
        actions.onInsertLink();
        return;
      }
      if (mod && !e.shiftKey && key === 't') {
        e.preventDefault();
        actions.onInsertTable();
        return;
      }
      if (mod && e.shiftKey && key === 'k') {
        e.preventDefault();
        actions.onInsertCodeBlock();
        return;
      }
      if (mod && e.shiftKey && key === 'm') {
        e.preventDefault();
        actions.onInsertMathBlock();
        return;
      }
      if (mod && e.shiftKey && key === 'q') {
        e.preventDefault();
        actions.onToggleBlockquote();
        return;
      }
      if (mod && e.shiftKey && key === 'i') {
        e.preventDefault();
        actions.onInsertImage();
        return;
      }
      if (e.altKey && e.shiftKey && key === '5') {
        e.preventDefault();
        actions.onToggleStrike();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [actions, openFolderSearch, sourceMode]);

  return (
    <div className="app-shell">
      <TitleBar
        fileName={file.name}
        isDirty={isDirty}
        theme={theme}
        sidebarOpen={sidebarOpen}
        sourceMode={sourceMode}
        recentFiles={recentFiles}
        actions={actions}
      />

      <main className="app-main">
        {sidebarOpen && (
          <Sidebar
            activeTab={sidebarTab}
            onTabChange={handleSidebarTabChange}
            outline={outline}
            activeHeadingIndex={sourceMode ? -1 : activeHeadingIndex}
            onSelectHeading={handleSelectHeading}
            folderTree={folderTree}
            activeFilePath={file.path}
            onOpenFolder={() => void handleOpenFolder()}
            onOpenFileByPath={handleOpenFileByPath}
            onCreateNewFile={handleCreateNewFileInFolder}
            onRenameFile={handleRenameFile}
            onDeleteFile={handleDeleteFile}
            onOpenSearchMatch={handleOpenSearchMatch}
          />
        )}

        <section className="editor-workspace">
          <FindBar
            open={findOpen}
            sourceMode={sourceMode}
            editor={editorInstance}
            sourceEditorRef={sourceEditorRef}
            jumpRequest={findJump}
            onClose={() => setFindOpen(false)}
          />

          {sourceMode ? (
            <Suspense
              fallback={<div style={{ padding: 24, color: 'var(--gh-fg-muted)' }}>正在加载源代码编辑器...</div>}
            >
              <LazySourceEditor
                ref={sourceEditorRef}
                value={sourceDoc.text}
                docKey={sourceDoc.key}
                theme={theme}
                onChange={handleSourceChange}
              />
            </Suspense>
          ) : (
            <TyporaEditor
              initialDoc={editorDoc}
              docKey={docKey}
              baseDir={file.dir}
              theme={theme}
              onDocChange={handleDocChange}
              onEditorReady={handleEditorReady}
              onContentLoaded={handleContentLoaded}
              onActiveHeadingChange={setActiveHeadingIndex}
            />
          )}

          {toastMsg && <div className="app-toast">{toastMsg}</div>}
        </section>
      </main>

      <StatusBar
        stats={stats}
        sourceMode={sourceMode}
        sidebarOpen={sidebarOpen}
        theme={theme}
        onToggleSidebar={handleToggleSidebar}
        onToggleSourceMode={() => void handleToggleSourceMode()}
        onToggleTheme={() => handleSetTheme(theme === 'light' ? 'dark' : 'light')}
      />

      <PromptModal modal={modal} onClose={() => setModal({ type: 'none' })} />
    </div>
  );
};

export default App;
