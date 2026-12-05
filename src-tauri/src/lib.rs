mod config;
mod fs_ops;
pub mod markdown;
mod search;
mod textio;
mod tree;
mod watcher;

use config::{load_config, save_config, AppConfig};
use fs_ops::{
    create_markdown_file_at, inline_local_image_data_url, make_relative_or_abs_image_path,
    read_text_file, rename_file_at, resolve_relative_path, trash_markdown_file,
    validate_external_url, write_text_file, FileData, SavedFile, WriteOptions,
};
use markdown::{BlockInput, DocStore, ParsedDoc};
use search::{SearchResponse, SearchState};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use textio::LineEnding;
use tree::{build_folder_tree, FolderTreePayload};
use watcher::{RecentWrites, WatcherState};

const TREE_DEPTH: usize = 8;
const SEARCH_MAX_RESULTS: usize = 2000;

/// Run blocking work off the main thread.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("Background task failed: {e}"))?
}

fn remember_recent(path: &str) {
    let mut cfg = load_config();
    cfg.record_recent_file(path);
    let _ = save_config(&cfg);
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDocument {
    pub file: FileData,
    pub parsed: ParsedDoc,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialStatePayload {
    pub config: AppConfig,
    pub initial_file: Option<FileData>,
    pub parsed: ParsedDoc,
    pub folder_tree: Option<FolderTreePayload>,
}

#[derive(Default)]
struct LaunchHandoff {
    ready: AtomicBool,
    pending: Mutex<Option<PathBuf>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenPathPayload {
    path: String,
    is_dir: bool,
}

fn extract_launch_path(args: &[String], cwd: Option<&Path>) -> Option<PathBuf> {
    let mut after_double_dash = false;
    for arg in args.iter().skip(1) {
        if arg == "--" {
            after_double_dash = true;
            continue;
        }
        if !after_double_dash && arg.starts_with('-') {
            continue;
        }
        let cleaned = arg.trim().trim_matches('"');
        if cleaned.is_empty() {
            continue;
        }
        let raw = Path::new(cleaned);
        let candidate = if raw.is_relative() {
            match cwd {
                Some(base) => base.join(raw),
                None => raw.to_path_buf(),
            }
        } else {
            raw.to_path_buf()
        };
        if candidate.is_file() || candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

fn open_document_blocking(docs: &DocStore, path: &Path) -> Result<OpenedDocument, String> {
    let file = read_text_file(path)?;
    let parsed = markdown::parse_markdown(docs, &file.content);
    remember_recent(&file.path);
    Ok(OpenedDocument { file, parsed })
}

// ---------------------------------------------------------------------------------------------
// Startup & documents
// ---------------------------------------------------------------------------------------------

#[tauri::command]
async fn get_initial_state(
    app: AppHandle,
    fallback_markdown: String,
    docs: State<'_, Arc<DocStore>>,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
    handoff: State<'_, LaunchHandoff>,
) -> Result<InitialStatePayload, String> {
    let docs = docs.inner().clone();
    let pending_path = handoff.pending.lock().ok().and_then(|mut g| g.take());
    let payload = blocking(move || {
        let mut cfg = load_config();
        let mut initial_file = None;
        let mut parsed = None;
        let mut folder_tree = None;

        let launch_target = pending_path.or_else(|| {
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().ok();
            extract_launch_path(&args, cwd.as_deref())
        });

        if let Some(arg_path) = launch_target {
            if arg_path.is_file() {
                if let Ok(opened) = open_document_blocking(&docs, &arg_path) {
                    if let Some(parent) = arg_path.parent() {
                        folder_tree = build_folder_tree(parent, TREE_DEPTH).ok();
                    }
                    parsed = Some(opened.parsed);
                    initial_file = Some(opened.file);
                    cfg = load_config();
                }
            } else if arg_path.is_dir() {
                if let Ok(tree) = build_folder_tree(&arg_path, TREE_DEPTH) {
                    cfg.last_folder = Some(tree.root_path.clone());
                    let _ = save_config(&cfg);
                    folder_tree = Some(tree);
                }
            }
        }
        if folder_tree.is_none() {
            if let Some(last) = cfg.last_folder.clone() {
                folder_tree = build_folder_tree(Path::new(&last), TREE_DEPTH).ok();
            }
        }
        let parsed = parsed.unwrap_or_else(|| markdown::parse_markdown(&docs, &fallback_markdown));
        Ok(InitialStatePayload {
            config: cfg,
            initial_file,
            parsed,
            folder_tree,
        })
    })
    .await?;

    let writes = writes.inner().clone();
    if let Some(tree) = &payload.folder_tree {
        watcher.set_folder(&app, writes.clone(), Some(PathBuf::from(&tree.root_path)));
    }
    if let Some(file) = &payload.initial_file {
        watcher.set_file(&app, writes, Some(PathBuf::from(&file.path)));
    }
    handoff.ready.store(true, Ordering::Release);
    Ok(payload)
}

#[tauri::command]
async fn open_file_dialog(
    app: AppHandle,
    docs: State<'_, Arc<DocStore>>,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<Option<OpenedDocument>, String> {
    let docs = docs.inner().clone();
    let opened = blocking(move || {
        let picked = rfd::FileDialog::new()
            .add_filter("Markdown", &["md", "markdown", "mdown", "mkd", "txt"])
            .add_filter("All Files", &["*"])
            .pick_file();
        match picked {
            Some(path) => open_document_blocking(&docs, &path).map(Some),
            None => Ok(None),
        }
    })
    .await?;
    if let Some(doc) = &opened {
        watcher.set_file(&app, writes.inner().clone(), Some(PathBuf::from(&doc.file.path)));
    }
    Ok(opened)
}

#[tauri::command]
async fn open_document(
    app: AppHandle,
    path: String,
    docs: State<'_, Arc<DocStore>>,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<OpenedDocument, String> {
    let docs = docs.inner().clone();
    let target = PathBuf::from(&path);
    let opened = blocking(move || open_document_blocking(&docs, &target)).await?;
    watcher.set_file(&app, writes.inner().clone(), Some(PathBuf::from(&opened.file.path)));
    Ok(opened)
}

#[tauri::command]
async fn parse_markdown(text: String, docs: State<'_, Arc<DocStore>>) -> Result<ParsedDoc, String> {
    let docs = docs.inner().clone();
    blocking(move || Ok(markdown::parse_markdown(&docs, &text))).await
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum SaveContent {
    Blocks {
        #[serde(rename = "docId")]
        doc_id: Option<u64>,
        blocks: Vec<BlockInput>,
    },
    Markdown {
        markdown: String,
    },
}

fn resolve_content(docs: &DocStore, content: SaveContent) -> Result<String, String> {
    match content {
        SaveContent::Markdown { markdown } => Ok(markdown),
        SaveContent::Blocks { doc_id, blocks } => {
            let stored = doc_id.and_then(|id| docs.get(id));
            markdown::serialize_blocks(stored.as_deref(), &blocks)
        }
    }
}

#[tauri::command]
async fn serialize_document(
    doc_id: Option<u64>,
    blocks: Vec<BlockInput>,
    docs: State<'_, Arc<DocStore>>,
) -> Result<String, String> {
    let docs = docs.inner().clone();
    blocking(move || resolve_content(&docs, SaveContent::Blocks { doc_id, blocks })).await
}

#[tauri::command]
fn release_document(doc_id: u64, docs: State<'_, Arc<DocStore>>) {
    docs.release(doc_id);
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveMeta {
    encoding: Option<String>,
    has_bom: Option<bool>,
    line_ending: Option<LineEnding>,
    expected_mtime_ms: Option<u64>,
    force: Option<bool>,
}

fn write_document(
    docs: &DocStore,
    writes: &RecentWrites,
    path: &Path,
    content: SaveContent,
    meta: &SaveMeta,
    check_conflict: bool,
) -> Result<SavedFile, String> {
    let text = resolve_content(docs, content)?;
    if check_conflict && !meta.force.unwrap_or(false) {
        if let (Some(expected), Some(current)) = (meta.expected_mtime_ms, textio::mtime_ms(path)) {
            if expected != current {
                return Err("CONFLICT:文件已被其他程序修改".to_string());
            }
        }
    }
    let opts = WriteOptions {
        encoding: meta.encoding.as_deref().unwrap_or("UTF-8"),
        has_bom: meta.has_bom.unwrap_or(false),
        line_ending: meta.line_ending.unwrap_or_default(),
    };
    writes.mark(path);
    let saved = write_text_file(path, &text, &opts)?;
    writes.mark(path);
    remember_recent(&saved.path);
    Ok(saved)
}

#[tauri::command]
async fn save_document(
    path: String,
    content: SaveContent,
    meta: Option<SaveMeta>,
    docs: State<'_, Arc<DocStore>>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<SavedFile, String> {
    let docs = docs.inner().clone();
    let writes = writes.inner().clone();
    blocking(move || {
        let meta = meta.unwrap_or_default();
        write_document(&docs, &writes, Path::new(&path), content, &meta, true)
    })
    .await
}

#[tauri::command]
async fn save_document_as(
    app: AppHandle,
    content: SaveContent,
    meta: Option<SaveMeta>,
    default_name: Option<String>,
    default_dir: Option<String>,
    docs: State<'_, Arc<DocStore>>,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<Option<SavedFile>, String> {
    let docs = docs.inner().clone();
    let writes_c = writes.inner().clone();
    let saved = blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("Markdown", &["md", "markdown"])
            .set_file_name(default_name.as_deref().unwrap_or("Untitled.md"));
        if let Some(dir) = default_dir.as_deref().map(Path::new).filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        let Some(path) = dialog.save_file() else {
            return Ok(None);
        };
        let meta = meta.unwrap_or_default();
        write_document(&docs, &writes_c, &path, content, &meta, false).map(Some)
    })
    .await?;
    if let Some(file) = &saved {
        watcher.set_file(&app, writes.inner().clone(), Some(PathBuf::from(&file.path)));
    }
    Ok(saved)
}

#[tauri::command]
async fn stat_file(path: String) -> Result<Option<u64>, String> {
    blocking(move || Ok(textio::mtime_ms(Path::new(&path)))).await
}

#[tauri::command]
fn watch_file(
    app: AppHandle,
    path: Option<String>,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) {
    watcher.set_file(&app, writes.inner().clone(), path.map(PathBuf::from));
}

// ---------------------------------------------------------------------------------------------
// Folders, files & search
// ---------------------------------------------------------------------------------------------

#[tauri::command]
async fn open_folder_dialog(
    app: AppHandle,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<Option<FolderTreePayload>, String> {
    let tree = blocking(|| {
        let Some(folder) = rfd::FileDialog::new().pick_folder() else {
            return Ok(None);
        };
        let tree = build_folder_tree(&folder, TREE_DEPTH)?;
        let mut cfg = load_config();
        cfg.last_folder = Some(tree.root_path.clone());
        let _ = save_config(&cfg);
        Ok(Some(tree))
    })
    .await?;
    if let Some(t) = &tree {
        watcher.set_folder(&app, writes.inner().clone(), Some(PathBuf::from(&t.root_path)));
    }
    Ok(tree)
}

/// Open a folder by path (e.g. drag & drop) and remember it.
#[tauri::command]
async fn open_folder_path(
    app: AppHandle,
    folder_path: String,
    watcher: State<'_, WatcherState>,
    writes: State<'_, Arc<RecentWrites>>,
) -> Result<FolderTreePayload, String> {
    let tree = blocking(move || {
        let tree = build_folder_tree(Path::new(&folder_path), TREE_DEPTH)?;
        let mut cfg = load_config();
        cfg.last_folder = Some(tree.root_path.clone());
        let _ = save_config(&cfg);
        Ok(tree)
    })
    .await?;
    watcher.set_folder(&app, writes.inner().clone(), Some(PathBuf::from(&tree.root_path)));
    Ok(tree)
}

/// Re-scan an already open folder (after filesystem changes).
#[tauri::command]
async fn load_folder_tree(folder_path: String) -> Result<FolderTreePayload, String> {
    blocking(move || build_folder_tree(Path::new(&folder_path), TREE_DEPTH)).await
}

#[tauri::command]
async fn create_markdown_file(folder_path: String, file_name: String) -> Result<FileData, String> {
    blocking(move || create_markdown_file_at(Path::new(&folder_path), &file_name)).await
}

#[tauri::command]
async fn delete_markdown_file(path: String) -> Result<(), String> {
    blocking(move || trash_markdown_file(Path::new(&path))).await
}

#[tauri::command]
async fn rename_markdown_file(path: String, new_name: String) -> Result<FileData, String> {
    blocking(move || rename_file_at(Path::new(&path), &new_name)).await
}

#[tauri::command]
async fn search_in_folder(
    root: String,
    query: String,
    case_sensitive: bool,
    state: State<'_, Arc<SearchState>>,
) -> Result<SearchResponse, String> {
    let state = state.inner().clone();
    let generation = state.begin();
    blocking(move || {
        search::search_folder(
            &state,
            generation,
            Path::new(&root),
            &query,
            case_sensitive,
            SEARCH_MAX_RESULTS,
        )
    })
    .await
}

#[tauri::command]
fn cancel_search(state: State<'_, Arc<SearchState>>) {
    state.cancel();
}

// ---------------------------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------------------------

#[tauri::command]
async fn export_html_dialog(
    html_content: String,
    default_name: Option<String>,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("HTML Document", &["html", "htm"])
            .set_file_name(default_name.as_deref().unwrap_or("document.html"));
        if let Some(dir) = default_dir.as_deref().map(Path::new).filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        let Some(path) = dialog.save_file() else {
            return Ok(None);
        };
        write_text_file(&path, &html_content, &WriteOptions::default())?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
async fn pick_image_dialog(base_dir: Option<String>) -> Result<Option<String>, String> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new().add_filter(
            "Images",
            &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"],
        );
        if let Some(dir) = base_dir.as_deref().map(Path::new).filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        Ok(dialog.pick_file().map(|img| {
            make_relative_or_abs_image_path(base_dir.as_deref().map(Path::new), &img)
        }))
    })
    .await
}

#[tauri::command]
fn resolve_local_path(base_dir: Option<String>, raw_src: String) -> String {
    resolve_relative_path(base_dir.as_deref(), &raw_src)
}

#[tauri::command]
async fn inline_local_image(
    base_dir: Option<String>,
    raw_src: String,
) -> Result<Option<String>, String> {
    blocking(move || Ok(inline_local_image_data_url(base_dir.as_deref(), &raw_src))).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    validate_external_url(&url)?;
    open::that(&url).map_err(|e| format!("Failed to open URL '{url}': {e}"))
}

#[tauri::command]
async fn update_ui_preferences(
    theme: String,
    sidebar_open: bool,
    sidebar_tab: String,
) -> Result<AppConfig, String> {
    blocking(move || {
        let mut cfg = load_config();
        cfg.apply_ui_preferences(theme, sidebar_open, sidebar_tab);
        save_config(&cfg)?;
        Ok(cfg)
    })
    .await
}

#[tauri::command]
fn set_window_title(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_title(&title)
            .map_err(|e| format!("Failed to set window title: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn pick_pdf_save_path(
    default_name: Option<String>,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    blocking(move || {
        let mut dialog = rfd::FileDialog::new()
            .add_filter("PDF Document", &["pdf"])
            .set_file_name(default_name.as_deref().unwrap_or("document.pdf"));
        if let Some(dir) = default_dir.as_deref().map(Path::new).filter(|p| p.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        Ok(dialog.save_file().map(|p| p.to_string_lossy().to_string()))
    })
    .await
}

#[cfg(windows)]
fn print_webview_to_pdf_windows(
    window: &tauri::WebviewWindow,
    output_path: &Path,
) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use std::sync::mpsc;
    use std::time::Duration;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, PCWSTR};

    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建输出目录: {e}"))?;
        }
    }

    let wide_path: Vec<u16> = output_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let (tx, rx) = mpsc::channel::<Result<(), String>>();

    window
        .with_webview(move |webview| {
            let start_result: Result<(), String> = unsafe {
                (|| {
                    let core = webview
                        .controller()
                        .CoreWebView2()
                        .map_err(|e| format!("CoreWebView2 不可用: {e}"))?;
                    let webview7: ICoreWebView2_7 = core
                        .cast()
                        .map_err(|e| format!("ICoreWebView2_7 不可用: {e}"))?;
                    let env6: ICoreWebView2Environment6 = webview
                        .environment()
                        .cast()
                        .map_err(|e| format!("ICoreWebView2Environment6 不可用: {e}"))?;

                    let settings = env6
                        .CreatePrintSettings()
                        .map_err(|e| format!("创建打印设置失败: {e}"))?;
                    settings
                        .SetShouldPrintHeaderAndFooter(false)
                        .map_err(|e| format!("禁用页眉页脚失败: {e}"))?;
                    settings
                        .SetShouldPrintBackgrounds(true)
                        .map_err(|e| format!("启用背景图形失败: {e}"))?;
                    let _ = settings.SetMarginTop(0.6);
                    let _ = settings.SetMarginBottom(0.6);
                    let _ = settings.SetMarginLeft(0.65);
                    let _ = settings.SetMarginRight(0.65);

                    let tx_done = tx.clone();
                    let handler = PrintToPdfCompletedHandler::create(Box::new(
                        move |error_code, is_successful| {
                            let res = match error_code {
                                Ok(()) if is_successful => Ok(()),
                                Ok(()) => Err("WebView2 未能完成 PDF 写入".to_string()),
                                Err(e) => Err(format!("PDF 渲染失败: {e}")),
                            };
                            let _ = tx_done.send(res);
                            Ok(())
                        },
                    ));

                    webview7
                        .PrintToPdf(PCWSTR::from_raw(wide_path.as_ptr()), &settings, &handler)
                        .map_err(|e| format!("调用 PrintToPdf 失败: {e}"))?;
                    Ok(())
                })()
            };

            if let Err(err) = start_result {
                let _ = tx.send(Err(err));
            }
        })
        .map_err(|e| format!("无法访问 WebView: {e}"))?;

    rx.recv_timeout(Duration::from_secs(60))
        .map_err(|_| "导出 PDF 超时".to_string())?
}

#[tauri::command]
async fn export_webview_pdf(app: AppHandle, path: String) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    blocking(move || {
        #[cfg(windows)]
        {
            print_webview_to_pdf_windows(&window, Path::new(&path))
        }
        #[cfg(not(windows))]
        {
            let _ = (&window, &path);
            Err("当前平台暂不支持直接导出 PDF".to_string())
        }
    })
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            if let Some(target) = extract_launch_path(&argv, Some(Path::new(&cwd))) {
                let is_dir = target.is_dir();
                let path_str = target.to_string_lossy().to_string();
                if let Some(handoff) = app.try_state::<LaunchHandoff>() {
                    if !handoff.ready.load(Ordering::Acquire) {
                        if let Ok(mut guard) = handoff.pending.lock() {
                            *guard = Some(target);
                        }
                        return;
                    }
                }
                let _ = app.emit(
                    "open-path-request",
                    OpenPathPayload {
                        path: path_str,
                        is_dir,
                    },
                );
            }
        }))
        .manage(LaunchHandoff::default())
        .manage(Arc::new(DocStore::new()))
        .manage(Arc::new(RecentWrites::default()))
        .manage(Arc::new(SearchState::default()))
        .manage(WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            get_initial_state,
            open_file_dialog,
            open_document,
            parse_markdown,
            serialize_document,
            release_document,
            save_document,
            save_document_as,
            stat_file,
            watch_file,
            open_folder_dialog,
            open_folder_path,
            load_folder_tree,
            create_markdown_file,
            delete_markdown_file,
            rename_markdown_file,
            search_in_folder,
            cancel_search,
            export_html_dialog,
            pick_image_dialog,
            resolve_local_path,
            inline_local_image,
            open_external_url,
            update_ui_preferences,
            set_window_title,
            pick_pdf_save_path,
            export_webview_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running mdloader");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mdloader_lib_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn extract_launch_path_skips_flags_and_resolves_relative_args() {
        let dir = temp_dir("args");
        let file = dir.join("note.md");
        fs::write(&file, "# Hi\n").unwrap();

        let args = vec![
            "mdloader.exe".to_string(),
            "--some-flag".to_string(),
            "-x".to_string(),
            "\"note.md\"".to_string(),
        ];
        assert_eq!(extract_launch_path(&args, Some(&dir)).as_deref(), Some(file.as_path()));

        let missing = vec!["mdloader.exe".to_string(), "missing.md".to_string()];
        assert!(extract_launch_path(&missing, Some(&dir)).is_none());

        let _ = fs::remove_dir_all(dir);
    }
}
