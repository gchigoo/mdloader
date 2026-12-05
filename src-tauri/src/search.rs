//! Full-text search across the open folder (parallel walk, cancellable).

use crate::textio;
use crate::tree::{is_supported_markdown_file, walker};
use ignore::WalkState;
use regex::RegexBuilder;
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_MATCHES_PER_FILE: usize = 100;
const PREVIEW_CHARS: usize = 120;

#[derive(Default)]
pub struct SearchState {
    generation: AtomicU64,
}

impl SearchState {
    pub fn begin(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    fn is_current(&self, generation: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == generation
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    /// 1-based line number in the Markdown source.
    pub line: u32,
    /// 0-based index of this match among all matches in the file.
    pub occurrence: u32,
    pub preview: String,
    /// Match position inside `preview`, in UTF-16 code units (for direct use in JS).
    pub preview_start: u32,
    pub preview_len: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileResult {
    pub path: String,
    pub name: String,
    pub rel_path: String,
    pub matches: Vec<SearchMatch>,
    pub total_in_file: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub results: Vec<SearchFileResult>,
    pub files_scanned: u32,
    pub total_matches: u32,
    pub truncated: bool,
    pub cancelled: bool,
    pub elapsed_ms: u64,
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Build a preview window of the line around the match.
fn make_preview(line: &str, start: usize, end: usize) -> (String, u32, u32) {
    let before = &line[..start];
    let matched = &line[start..end];
    let after = &line[end..];

    let before_chars: Vec<char> = before.chars().collect();
    let context = PREVIEW_CHARS.saturating_sub(matched.chars().count()) / 3;
    let skip = before_chars.len().saturating_sub(context);
    let mut prefix: String = before_chars[skip..].iter().collect();
    if skip > 0 {
        prefix.insert(0, '…');
    }
    let prefix = prefix.trim_start().to_string();

    let budget = PREVIEW_CHARS.saturating_sub(prefix.chars().count() + matched.chars().count());
    let mut suffix: String = after.chars().take(budget).collect();
    if after.chars().count() > budget {
        suffix.push('…');
    }

    let preview = format!("{prefix}{matched}{suffix}");
    (preview, utf16_len(&prefix), utf16_len(matched))
}

fn search_file(path: &Path, re: &regex::Regex) -> Option<(Vec<SearchMatch>, u32)> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > MAX_FILE_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let text = textio::decode(&bytes).text;
    let mut matches = Vec::new();
    let mut total = 0u32;
    for (line_index, line) in text.lines().enumerate() {
        for m in re.find_iter(line) {
            if m.start() == m.end() {
                continue;
            }
            if matches.len() < MAX_MATCHES_PER_FILE {
                let (preview, preview_start, preview_len) = make_preview(line, m.start(), m.end());
                matches.push(SearchMatch {
                    line: line_index as u32 + 1,
                    occurrence: total,
                    preview,
                    preview_start,
                    preview_len,
                });
            }
            total += 1;
        }
    }
    (total > 0).then_some((matches, total))
}

pub fn search_folder(
    state: &SearchState,
    generation: u64,
    root: &Path,
    query: &str,
    case_sensitive: bool,
    max_results: usize,
) -> Result<SearchResponse, String> {
    let started = Instant::now();
    if query.is_empty() {
        return Ok(SearchResponse {
            results: Vec::new(),
            files_scanned: 0,
            total_matches: 0,
            truncated: false,
            cancelled: false,
            elapsed_ms: 0,
        });
    }
    if !root.is_dir() {
        return Err(format!("Path is not a directory: {}", root.display()));
    }
    let re = RegexBuilder::new(&regex::escape(query))
        .case_insensitive(!case_sensitive)
        .build()
        .map_err(|e| format!("Invalid query: {e}"))?;

    let results: Mutex<Vec<SearchFileResult>> = Mutex::new(Vec::new());
    let files_scanned = AtomicUsize::new(0);
    let total_matches = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);
    let cancelled = AtomicBool::new(false);

    walker(root, None).build_parallel().run(|| {
        let re = re.clone();
        let results = &results;
        let files_scanned = &files_scanned;
        let total_matches = &total_matches;
        let truncated = &truncated;
        let cancelled = &cancelled;
        Box::new(move |entry| {
            if !state.is_current(generation) {
                cancelled.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            if total_matches.load(Ordering::Relaxed) >= max_results {
                truncated.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            let Ok(entry) = entry else {
                return WalkState::Continue;
            };
            if !entry.file_type().is_some_and(|t| t.is_file())
                || !is_supported_markdown_file(entry.path())
            {
                return WalkState::Continue;
            }
            files_scanned.fetch_add(1, Ordering::Relaxed);
            if let Some((matches, total)) = search_file(entry.path(), &re) {
                total_matches.fetch_add(matches.len(), Ordering::Relaxed);
                let path = entry.path();
                let rel_path = path
                    .strip_prefix(root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .to_string();
                if let Ok(mut list) = results.lock() {
                    list.push(SearchFileResult {
                        path: path.to_string_lossy().to_string(),
                        name: path
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_default(),
                        rel_path,
                        matches,
                        total_in_file: total,
                    });
                }
            }
            WalkState::Continue
        })
    });

    let mut results = results.into_inner().unwrap_or_default();
    results.sort_by_key(|r| r.rel_path.to_lowercase());
    Ok(SearchResponse {
        results,
        files_scanned: files_scanned.load(Ordering::Relaxed) as u32,
        total_matches: total_matches.load(Ordering::Relaxed) as u32,
        truncated: truncated.load(Ordering::Relaxed),
        cancelled: cancelled.load(Ordering::Relaxed),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn finds_matches_with_lines_occurrences_and_previews() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("mdloader_search_{nanos}"));
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::write(root.join("a.md"), "# Rust\n\nrust is fast. RUST!\n").unwrap();
        fs::write(root.join("sub").join("b.markdown"), "中文 Rust 编辑器\n").unwrap();
        fs::write(root.join("c.png"), "rust").unwrap();
        fs::write(root.join("node_modules").join("x.md"), "rust").unwrap();

        let state = SearchState::default();
        let gen = state.begin();
        let res = search_folder(&state, gen, &root, "rust", false, 1000).unwrap();
        assert_eq!(res.results.len(), 2);
        assert_eq!(res.total_matches, 4);
        let a = &res.results[0];
        assert_eq!(a.name, "a.md");
        assert_eq!(a.matches[0].line, 1);
        assert_eq!(a.matches[2].occurrence, 2);
        assert_eq!(a.matches[2].line, 3);

        let b = &res.results[1];
        let m = &b.matches[0];
        let units: Vec<u16> = m.preview.encode_utf16().collect();
        let hit = String::from_utf16(
            &units[m.preview_start as usize..(m.preview_start + m.preview_len) as usize],
        )
        .unwrap();
        assert_eq!(hit, "Rust");

        let sensitive = search_folder(&state, gen, &root, "RUST", true, 1000).unwrap();
        assert_eq!(sensitive.total_matches, 1);

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn stale_generation_is_cancelled() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("mdloader_search_cancel_{nanos}"));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "hello").unwrap();
        let state = SearchState::default();
        let gen = state.begin();
        state.cancel();
        let res = search_folder(&state, gen, &root, "hello", false, 1000).unwrap();
        assert!(res.cancelled);
        assert!(res.results.is_empty());
        let _ = fs::remove_dir_all(root);
    }
}
