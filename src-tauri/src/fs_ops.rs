use crate::textio::{self, LineEnding};
use crate::tree::is_supported_markdown_file;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// A text file read from disk, plus everything needed to write it back unchanged.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileData {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub content: String,
    pub encoding: String,
    pub has_bom: bool,
    pub line_ending: LineEnding,
    pub mtime_ms: Option<u64>,
}

/// File metadata after a save (no content).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub encoding: String,
    pub has_bom: bool,
    pub line_ending: LineEnding,
    pub mtime_ms: Option<u64>,
    pub warning: Option<String>,
}

fn name_and_dir(path: &Path) -> (String, String) {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled.md")
        .to_string();
    let dir = path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    (name, dir)
}

pub fn read_text_file(path: &Path) -> Result<FileData, String> {
    let bytes = fs::read(path).map_err(|e| format!("Failed to read '{}': {e}", path.display()))?;
    let decoded = textio::decode(&bytes);
    let (name, dir) = name_and_dir(path);
    Ok(FileData {
        path: path.to_string_lossy().to_string(),
        name,
        dir,
        content: decoded.text,
        encoding: decoded.encoding,
        has_bom: decoded.has_bom,
        line_ending: decoded.line_ending,
        mtime_ms: textio::mtime_ms(path),
    })
}

pub struct WriteOptions<'a> {
    pub encoding: &'a str,
    pub has_bom: bool,
    pub line_ending: LineEnding,
}

impl Default for WriteOptions<'_> {
    fn default() -> Self {
        Self {
            encoding: "UTF-8",
            has_bom: false,
            line_ending: LineEnding::Lf,
        }
    }
}

pub fn write_text_file(path: &Path, text: &str, opts: &WriteOptions) -> Result<SavedFile, String> {
    let encoded = textio::encode(text, opts.encoding, opts.has_bom, opts.line_ending);
    textio::atomic_write(path, &encoded.bytes)
        .map_err(|e| format!("Failed to write '{}': {e}", path.display()))?;
    let (name, dir) = name_and_dir(path);
    Ok(SavedFile {
        path: path.to_string_lossy().to_string(),
        name,
        dir,
        has_bom: opts.has_bom && encoded.encoding == opts.encoding,
        encoding: encoded.encoding,
        line_ending: opts.line_ending,
        mtime_ms: textio::mtime_ms(path),
        warning: encoded.warning,
    })
}

fn normalize_path_lexical(path: &Path) -> PathBuf {
    let mut stack: Vec<Component> = Vec::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if matches!(stack.last(), Some(Component::Normal(_))) {
                    stack.pop();
                } else if !matches!(stack.last(), Some(Component::RootDir)) {
                    stack.push(comp);
                }
            }
            _ => stack.push(comp),
        }
    }
    stack.iter().collect()
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn resolve_relative_path(base_dir: Option<&str>, raw_src: &str) -> String {
    let trimmed = raw_src.trim();
    if trimmed.is_empty() {
        return String::new();
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("data:")
        || lower.starts_with("blob:")
        || lower.starts_with("asset:")
        || lower.starts_with("mailto:")
        || trimmed.starts_with('#')
    {
        return trimmed.to_string();
    }

    let decoded = percent_decode(trimmed);
    let candidate = Path::new(&decoded);
    if candidate.is_absolute() {
        return normalize_path_lexical(candidate).to_string_lossy().to_string();
    }

    match base_dir {
        Some(base) if !base.trim().is_empty() => {
            let joined = Path::new(base).join(candidate);
            normalize_path_lexical(&joined).to_string_lossy().to_string()
        }
        _ => decoded,
    }
}

pub fn validate_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") {
        Ok(())
    } else {
        Err(format!("Blocked unsupported URL scheme: {trimmed}"))
    }
}

const MAX_INLINE_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    let mut chunks = bytes.chunks_exact(3);
    for c in &mut chunks {
        let n = ((c[0] as u32) << 16) | ((c[1] as u32) << 8) | (c[2] as u32);
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        out.push(TABLE[(n & 0x3f) as usize] as char);
    }
    let rem = chunks.remainder();
    match rem.len() {
        1 => {
            let n = (rem[0] as u32) << 16;
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push('=');
            out.push('=');
        }
        2 => {
            let n = ((rem[0] as u32) << 16) | ((rem[1] as u32) << 8);
            out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

fn detect_image_mime(path: &Path, bytes: &[u8]) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("png") => return Some("image/png"),
        Some("jpg" | "jpeg") => return Some("image/jpeg"),
        Some("gif") => return Some("image/gif"),
        Some("webp") => return Some("image/webp"),
        Some("svg") => return Some("image/svg+xml"),
        Some("bmp") => return Some("image/bmp"),
        Some("ico") => return Some("image/x-icon"),
        Some("avif") => return Some("image/avif"),
        Some(_) => return None,
        None => {}
    }
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xFF\xD8\xFF") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub fn inline_local_image_data_url(base_dir: Option<&str>, raw_src: &str) -> Option<String> {
    let trimmed = raw_src.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    for prefix in [
        "http://",
        "https://",
        "data:",
        "blob:",
        "asset:",
        "mailto:",
        "javascript:",
        "vbscript:",
    ] {
        if lower.starts_with(prefix) {
            return None;
        }
    }

    let mut path = PathBuf::from(resolve_relative_path(base_dir, trimmed));
    if !path.is_file() {
        let no_frag = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
        if no_frag != trimmed {
            path = PathBuf::from(resolve_relative_path(base_dir, no_frag));
        }
    }
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_INLINE_IMAGE_BYTES {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    let mime = detect_image_mime(&path, &bytes)?;
    Some(format!("data:{mime};base64,{}", base64_encode(&bytes)))
}

pub fn make_relative_or_abs_image_path(base_dir: Option<&Path>, image_path: &Path) -> String {
    let Some(base) = base_dir else {
        return image_path.to_string_lossy().to_string();
    };

    let base_norm = normalize_path_lexical(base);
    let img_norm = normalize_path_lexical(image_path);
    let base_comps: Vec<Component> = base_norm.components().collect();
    let img_comps: Vec<Component> = img_norm.components().collect();

    if let (Some(Component::Prefix(bp)), Some(Component::Prefix(ip))) =
        (base_comps.first(), img_comps.first())
    {
        if bp.as_os_str().to_string_lossy().to_ascii_lowercase()
            != ip.as_os_str().to_string_lossy().to_ascii_lowercase()
        {
            return img_norm.to_string_lossy().to_string();
        }
    }

    let mut common_len = 0;
    while common_len < base_comps.len() && common_len < img_comps.len() {
        let same = match (&base_comps[common_len], &img_comps[common_len]) {
            (Component::Normal(a), Component::Normal(b)) => {
                if cfg!(windows) {
                    a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
                } else {
                    a == b
                }
            }
            (a, b) => a == b,
        };
        if !same {
            break;
        }
        common_len += 1;
    }

    if common_len == 0 {
        return img_norm.to_string_lossy().to_string();
    }

    let up_count = base_comps[common_len..]
        .iter()
        .filter(|c| matches!(c, Component::Normal(_)))
        .count();

    let mut parts: Vec<String> = Vec::new();
    if up_count == 0 {
        parts.push(".".to_string());
    } else {
        parts.extend(std::iter::repeat_n("..".to_string(), up_count));
    }
    for comp in &img_comps[common_len..] {
        if let Component::Normal(seg) = comp {
            parts.push(seg.to_string_lossy().to_string());
        }
    }
    parts.join("/")
}

fn validate_file_name(file_name: &str) -> Result<String, String> {
    let trimmed = file_name.trim();
    const FORBIDDEN: &[char] = &['/', '\\', ':', '*', '?', '"', '<', '>', '|'];
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.contains(FORBIDDEN) {
        return Err("文件名无效".to_string());
    }
    Ok(if is_supported_markdown_file(Path::new(trimmed)) {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    })
}

pub fn create_markdown_file_at(dir: &Path, file_name: &str) -> Result<FileData, String> {
    let final_name = validate_file_name(file_name)?;
    let target = dir.join(&final_name);
    if target.exists() {
        return Err(format!("文件已存在: {}", target.display()));
    }
    let stem = Path::new(&final_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled");
    write_text_file(&target, &format!("# {stem}\n"), &WriteOptions::default())?;
    read_text_file(&target)
}

/// Move a Markdown file to the system recycle bin.
pub fn trash_markdown_file(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("不是文件: {}", path.display()));
    }
    if !is_supported_markdown_file(path) {
        return Err("只能删除 Markdown / 文本文件".to_string());
    }
    trash::delete(path).map_err(|e| format!("移入回收站失败 '{}': {e}", path.display()))
}

pub fn rename_file_at(old_path: &Path, new_name: &str) -> Result<FileData, String> {
    let final_name = validate_file_name(new_name)?;
    let parent = old_path
        .parent()
        .ok_or_else(|| "File has no parent directory".to_string())?;
    let new_path = parent.join(final_name);
    let same_file_case_change = new_path.to_string_lossy().to_lowercase()
        == old_path.to_string_lossy().to_lowercase();
    if new_path.exists() && !same_file_case_change {
        return Err(format!("目标已存在: {}", new_path.display()));
    }
    fs::rename(old_path, &new_path)
        .map_err(|e| format!("重命名失败 '{}': {e}", old_path.display()))?;
    read_text_file(&new_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mdloader_fs_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_preserves_metadata_for_write_back() {
        let dir = temp_dir("meta");
        let file = dir.join("crlf.md");
        let original = b"\xEF\xBB\xBF# Hi\r\n\r\nBody\r\n";
        fs::write(&file, original).unwrap();
        let data = read_text_file(&file).unwrap();
        assert_eq!(data.content, "# Hi\n\nBody\n");
        assert!(data.has_bom);
        assert_eq!(data.line_ending, LineEnding::Crlf);
        assert!(data.mtime_ms.is_some());

        let opts = WriteOptions {
            encoding: &data.encoding,
            has_bom: data.has_bom,
            line_ending: data.line_ending,
        };
        write_text_file(&file, &data.content, &opts).unwrap();
        assert_eq!(fs::read(&file).unwrap(), original);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn resolve_relative_and_remote_paths() {
        assert_eq!(
            resolve_relative_path(Some("D:\\docs\\notes"), "https://example.com/a.png"),
            "https://example.com/a.png"
        );
        let resolved = resolve_relative_path(Some("D:\\docs\\notes"), "../images/pic%201.png");
        assert!(resolved.ends_with("docs\\images\\pic 1.png") || resolved.ends_with("docs/images/pic 1.png"));
        let cjk = resolve_relative_path(Some("D:\\docs"), "assets/%E6%88%AA%E5%9B%BE.png");
        assert!(cjk.ends_with("docs\\assets\\截图.png") || cjk.ends_with("docs/assets/截图.png"));
    }

    #[test]
    fn base64_matches_rfc4648_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foob"), "Zm9vYg==");
        assert_eq!(base64_encode(b"fooba"), "Zm9vYmE=");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn inline_local_image_embeds_images_and_skips_remote_or_non_image() {
        let dir = temp_dir("inline_img");
        let assets = dir.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let png = assets.join("tiny.png");
        fs::write(&png, b"\x89PNG\r\n\x1a\n\x00\x00\x00").unwrap();
        let txt = assets.join("note.txt");
        fs::write(&txt, b"hello").unwrap();

        let base = dir.to_string_lossy().to_string();
        let data_url = inline_local_image_data_url(Some(&base), "./assets/tiny.png").unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"), "{data_url}");
        assert!(inline_local_image_data_url(Some(&base), "https://example.com/a.png").is_none());
        assert!(inline_local_image_data_url(Some(&base), "./assets/note.txt").is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn validate_external_url_allows_only_safe_schemes() {
        assert!(validate_external_url("https://github.com").is_ok());
        assert!(validate_external_url("mailto:user@example.com").is_ok());
        assert!(validate_external_url("file:///C:/Windows/System32/cmd.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn relative_image_paths_computed_cleanly() {
        let base = Some(Path::new("D:\\docs\\notes"));
        assert_eq!(make_relative_or_abs_image_path(base, Path::new("D:\\docs\\notes\\pic.png")), "./pic.png");
        assert_eq!(
            make_relative_or_abs_image_path(base, Path::new("D:\\docs\\notes\\assets\\pic.png")),
            "./assets/pic.png"
        );
        assert_eq!(make_relative_or_abs_image_path(base, Path::new("D:\\docs\\img\\pic.png")), "../img/pic.png");
        assert_eq!(make_relative_or_abs_image_path(base, Path::new("E:\\pic.png")), "E:\\pic.png");
    }

    #[test]
    fn file_names_are_validated() {
        assert_eq!(validate_file_name("notes").unwrap(), "notes.md");
        assert_eq!(validate_file_name("v1..2.md").unwrap(), "v1..2.md");
        assert!(validate_file_name("a/b").is_err());
        assert!(validate_file_name("a:b").is_err());
        assert!(validate_file_name("..").is_err());
    }

    #[test]
    fn trash_refuses_non_markdown_files() {
        let dir = temp_dir("trash");
        let file = dir.join("keep.exe");
        fs::write(&file, "x").unwrap();
        assert!(trash_markdown_file(&file).is_err());
        assert!(file.exists());
        let _ = fs::remove_dir_all(dir);
    }
}
