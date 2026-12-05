//! Folder tree for the sidebar, built with the `ignore` crate (parallel walk, honours .gitignore).

use ignore::{WalkBuilder, WalkState};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

pub const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".vscode",
    ".idea",
    ".hg",
    ".svn",
];

pub const SUPPORTED_EXTENSIONS: &[&str] = &["md", "markdown", "mdown", "mkd", "txt"];

const MAX_ENTRIES: usize = 50_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Option<Vec<FileTreeNode>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FolderTreePayload {
    pub root_path: String,
    pub root_name: String,
    pub nodes: Vec<FileTreeNode>,
    pub truncated: bool,
}

pub fn is_supported_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn is_ignored_dir_name(name: &str) -> bool {
    name.starts_with('.') || IGNORED_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

/// Walk builder shared by the tree and full-text search.
pub fn walker(root: &Path, max_depth: Option<usize>) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .max_depth(max_depth)
        .hidden(true)
        .git_ignore(true)
        .git_exclude(true)
        .git_global(false)
        .require_git(false)
        .parents(false)
        .follow_links(false)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
            !(is_dir && is_ignored_dir_name(&entry.file_name().to_string_lossy()))
        });
    builder
}

#[derive(Default)]
struct DirBuild {
    dirs: BTreeMap<String, (String, PathBuf, DirBuild)>,
    files: Vec<(String, PathBuf)>,
}

impl DirBuild {
    fn dir_at(&mut self, components: &[String], root: &Path) -> &mut DirBuild {
        let mut current = self;
        let mut path = root.to_path_buf();
        for name in components {
            path.push(name);
            current = &mut current
                .dirs
                .entry(name.to_lowercase())
                .or_insert_with(|| (name.clone(), path.clone(), DirBuild::default()))
                .2;
        }
        current
    }

    fn into_nodes(self) -> Vec<FileTreeNode> {
        let mut nodes: Vec<FileTreeNode> = self
            .dirs
            .into_values()
            .map(|(name, path, build)| FileTreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children: Some(build.into_nodes()),
            })
            .collect();
        let mut files = self.files;
        files.sort_by_key(|(name, _)| name.to_lowercase());
        nodes.extend(files.into_iter().map(|(name, path)| FileTreeNode {
            name,
            path: path.to_string_lossy().to_string(),
            is_dir: false,
            children: None,
        }));
        nodes
    }
}

pub fn build_folder_tree(root: &Path, max_depth: usize) -> Result<FolderTreePayload, String> {
    if !root.is_dir() {
        return Err(format!("Path is not a directory: {}", root.display()));
    }

    let entries: Mutex<Vec<(PathBuf, bool)>> = Mutex::new(Vec::new());
    let count = AtomicUsize::new(0);
    walker(root, Some(max_depth)).build_parallel().run(|| {
        Box::new(|result| {
            let Ok(entry) = result else {
                return WalkState::Continue;
            };
            if entry.depth() == 0 {
                return WalkState::Continue;
            }
            if count.load(Ordering::Relaxed) >= MAX_ENTRIES {
                return WalkState::Quit;
            }
            let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
            if is_dir || is_supported_markdown_file(entry.path()) {
                count.fetch_add(1, Ordering::Relaxed);
                if let Ok(rel) = entry.path().strip_prefix(root) {
                    if let Ok(mut list) = entries.lock() {
                        list.push((rel.to_path_buf(), is_dir));
                    }
                }
            }
            WalkState::Continue
        })
    });

    let mut tree = DirBuild::default();
    for (rel, is_dir) in entries.into_inner().unwrap_or_default() {
        let parts: Vec<String> = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect();
        if parts.is_empty() {
            continue;
        }
        if is_dir {
            tree.dir_at(&parts, root);
        } else {
            let (name, parents) = parts.split_last().expect("non-empty");
            tree.dir_at(parents, root)
                .files
                .push((name.clone(), root.join(&rel)));
        }
    }

    let root_name = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| root.to_string_lossy().to_string());
    Ok(FolderTreePayload {
        root_path: root.to_string_lossy().to_string(),
        root_name,
        nodes: tree.into_nodes(),
        truncated: count.load(Ordering::Relaxed) >= MAX_ENTRIES,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn tree_sorts_dirs_first_and_respects_ignores() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("mdloader_tree_{nanos}"));
        for d in ["beta", "Alpha", "empty_dir", "node_modules", ".git", "build"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        fs::write(root.join("z_note.md"), "# Z").unwrap();
        fs::write(root.join("A_note.md"), "# A").unwrap();
        fs::write(root.join("ignored.png"), "bin").unwrap();
        fs::write(root.join("Alpha").join("sub.markdown"), "# Sub").unwrap();
        fs::write(root.join("beta").join("notes.txt"), "text").unwrap();
        fs::write(root.join("node_modules").join("readme.md"), "skip").unwrap();
        fs::write(root.join(".git").join("desc.md"), "skip").unwrap();
        fs::write(root.join("build").join("out.md"), "skip").unwrap();
        fs::write(root.join(".gitignore"), "build/\n").unwrap();

        let tree = build_folder_tree(&root, 6).unwrap();
        let names: Vec<&str> = tree.nodes.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "beta", "empty_dir", "A_note.md", "z_note.md"]);
        assert_eq!(tree.nodes[0].children.as_ref().unwrap()[0].name, "sub.markdown");
        assert!(!tree.truncated);
        let _ = fs::remove_dir_all(root);
    }
}
