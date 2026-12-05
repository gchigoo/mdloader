//! Debounced filesystem watcher for the open folder and the open file.

use crate::textio::TEMP_SUFFIX;
use crate::tree::IGNORED_DIRS;
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(300);
const SELF_WRITE_GRACE: Duration = Duration::from_secs(2);

/// Whether `child` is `root` or lies inside it (case-insensitive on Windows).
fn is_within(child: &Path, root: &Path) -> bool {
    let norm = |p: &Path| -> Vec<String> {
        p.components()
            .map(|c| {
                let s = c.as_os_str().to_string_lossy().to_string();
                if cfg!(windows) {
                    s.to_lowercase()
                } else {
                    s
                }
            })
            .collect()
    };
    let (child, root) = (norm(child), norm(root));
    child.len() >= root.len() && child[..root.len()] == root[..]
}

fn path_key(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// Paths written by the app itself, so their change events are not reported back as external.
#[derive(Default)]
pub struct RecentWrites {
    inner: Mutex<HashMap<String, Instant>>,
}

impl RecentWrites {
    pub fn mark(&self, path: &Path) {
        if let Ok(mut map) = self.inner.lock() {
            let now = Instant::now();
            map.retain(|_, t| now.duration_since(*t) < SELF_WRITE_GRACE);
            map.insert(path_key(path), now);
        }
    }

    fn is_recent(&self, path: &Path) -> bool {
        self.inner
            .lock()
            .map(|map| {
                map.get(&path_key(path))
                    .is_some_and(|t| t.elapsed() < SELF_WRITE_GRACE)
            })
            .unwrap_or(false)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsChangedPayload {
    pub paths: Vec<String>,
}

#[derive(Default, Clone, PartialEq, Eq)]
struct Targets {
    folder: Option<PathBuf>,
    file: Option<PathBuf>,
}

impl Targets {
    /// (path, mode) roots to watch: the folder recursively, plus the file's own directory when
    /// the file lives outside that folder.
    fn roots(&self) -> Vec<(PathBuf, RecursiveMode)> {
        let mut roots = Vec::new();
        if let Some(folder) = &self.folder {
            roots.push((folder.clone(), RecursiveMode::Recursive));
        }
        if let Some(parent) = self.file.as_ref().and_then(|f| f.parent()) {
            let inside_folder = self
                .folder
                .as_ref()
                .is_some_and(|folder| is_within(parent, folder));
            if !inside_folder && parent.is_dir() {
                roots.push((parent.to_path_buf(), RecursiveMode::NonRecursive));
            }
        }
        roots
    }
}

#[derive(Default)]
pub struct WatcherState {
    inner: Mutex<WatcherInner>,
}

#[derive(Default)]
struct WatcherInner {
    targets: Targets,
    debouncer: Option<Debouncer<RecommendedWatcher, RecommendedCache>>,
}

fn is_noise(path: &Path) -> bool {
    path.components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        IGNORED_DIRS.iter().any(|d| d.eq_ignore_ascii_case(&name))
    }) || path
        .file_name()
        .is_some_and(|n| n.to_string_lossy().ends_with(TEMP_SUFFIX))
}

impl WatcherState {
    pub fn set_folder(&self, app: &AppHandle, writes: Arc<RecentWrites>, folder: Option<PathBuf>) {
        self.update(app, writes, |t| t.folder = folder);
    }

    pub fn set_file(&self, app: &AppHandle, writes: Arc<RecentWrites>, file: Option<PathBuf>) {
        self.update(app, writes, |t| t.file = file);
    }

    fn update(&self, app: &AppHandle, writes: Arc<RecentWrites>, change: impl FnOnce(&mut Targets)) {
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        let mut next = inner.targets.clone();
        change(&mut next);
        if next == inner.targets && inner.debouncer.is_some() {
            return;
        }
        let roots = next.roots();
        inner.targets = next;
        inner.debouncer = None; // drop (stop) the previous watcher first
        if roots.is_empty() {
            return;
        }

        let app_handle = app.clone();
        let handler = move |result: DebounceEventResult| {
            let Ok(events) = result else {
                return;
            };
            let mut paths: Vec<String> = Vec::new();
            for event in events {
                for path in &event.paths {
                    if is_noise(path) || writes.is_recent(path) {
                        continue;
                    }
                    let s = path.to_string_lossy().to_string();
                    if !paths.contains(&s) {
                        paths.push(s);
                    }
                }
            }
            if !paths.is_empty() {
                let _ = app_handle.emit("fs-changed", FsChangedPayload { paths });
            }
        };

        if let Ok(mut debouncer) = new_debouncer(DEBOUNCE, None, handler) {
            for (root, mode) in roots {
                let _ = debouncer.watch(&root, mode);
            }
            inner.debouncer = Some(debouncer);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_and_self_writes_are_filtered() {
        assert!(is_noise(Path::new("D:\\notes\\node_modules\\a.md")));
        assert!(is_noise(Path::new("D:\\notes\\.a.md.123.mdloader-tmp")));
        assert!(!is_noise(Path::new("D:\\notes\\a.md")));

        let writes = RecentWrites::default();
        writes.mark(Path::new("D:\\Notes\\A.md"));
        assert!(writes.is_recent(Path::new("d:/notes/a.md")) || !cfg!(windows));
        assert!(!writes.is_recent(Path::new("D:\\notes\\b.md")));
    }

    #[test]
    fn file_outside_folder_adds_non_recursive_root() {
        let dir = std::env::temp_dir();
        let t = Targets {
            folder: None,
            file: Some(dir.join("x.md")),
        };
        let roots = t.roots();
        assert_eq!(roots.len(), 1);
        assert!(matches!(roots[0].1, RecursiveMode::NonRecursive));

        let t = Targets {
            folder: Some(dir.clone()),
            file: Some(dir.join("x.md")),
        };
        assert_eq!(t.roots().len(), 1);
    }
}
