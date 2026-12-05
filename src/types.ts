import type { JSONContent } from '@tiptap/core';

export type ThemeMode = 'light' | 'dark';
export type SidebarTab = 'outline' | 'files' | 'search';
export type GithubAlertType = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';
export type LineEnding = 'lf' | 'crlf';

/** A text file read from disk plus what is needed to write it back unchanged. */
export interface FileData {
  path: string;
  name: string;
  dir: string;
  content: string;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  mtimeMs: number | null;
}

/** File metadata returned after a save. */
export interface SavedFile {
  path: string;
  name: string;
  dir: string;
  encoding: string;
  hasBom: boolean;
  lineEnding: LineEnding;
  mtimeMs: number | null;
  warning: string | null;
}

/** Markdown parsed by the Rust engine. */
export interface ParsedDoc {
  docId: number;
  doc: JSONContent;
  /** `blockRefs[i]` is the source block of `doc.content[i]` (consecutive blocks may share one). */
  blockRefs: Array<number | null>;
}

export interface OpenedDocument {
  file: FileData;
  parsed: ParsedDoc;
}

/** One top-level block sent to Rust for saving: untouched source ref or edited node JSON. */
export type BlockInput = { ref: number } | { node: JSONContent };

export interface SaveMeta {
  encoding?: string;
  hasBom?: boolean;
  lineEnding?: LineEnding;
  expectedMtimeMs?: number | null;
  force?: boolean;
}

export type SaveContent = { docId: number | null; blocks: BlockInput[] } | { markdown: string };

export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children?: FileTreeNode[];
}

export interface FolderTreePayload {
  rootPath: string;
  rootName: string;
  nodes: FileTreeNode[];
  truncated: boolean;
}

export interface AppConfig {
  theme: ThemeMode;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  recentFiles: string[];
  lastFolder: string | null;
}

export interface InitialStatePayload {
  config: AppConfig;
  initialFile: FileData | null;
  parsed: ParsedDoc;
  folderTree: FolderTreePayload | null;
}

export interface SearchMatch {
  line: number;
  occurrence: number;
  preview: string;
  previewStart: number;
  previewLen: number;
}

export interface SearchFileResult {
  path: string;
  name: string;
  relPath: string;
  matches: SearchMatch[];
  totalInFile: number;
}

export interface SearchResponse {
  results: SearchFileResult[];
  filesScanned: number;
  totalMatches: number;
  truncated: boolean;
  cancelled: boolean;
  elapsedMs: number;
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  index: number;
  line?: number;
}

export interface DocStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  lines: number;
  readingMinutes: number;
}
