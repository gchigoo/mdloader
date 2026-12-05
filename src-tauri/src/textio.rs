//! Text file I/O: encoding detection, BOM / line-ending preservation, atomic writes.

use encoding_rs::{Encoding, UTF_16BE, UTF_16LE, UTF_8};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum LineEnding {
    #[default]
    Lf,
    Crlf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decoded {
    /// Text with `\n` line endings.
    pub text: String,
    pub encoding: String,
    pub has_bom: bool,
    pub line_ending: LineEnding,
}

fn finish(raw: String, encoding: &str, has_bom: bool) -> Decoded {
    let crlf = raw.matches("\r\n").count();
    let lf_total = raw.matches('\n').count();
    let line_ending = if crlf > 0 && crlf * 2 >= lf_total {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    };
    let text = if raw.contains('\r') {
        raw.replace("\r\n", "\n")
    } else {
        raw
    };
    Decoded {
        text,
        encoding: encoding.to_string(),
        has_bom,
        line_ending,
    }
}

/// Decode file bytes: BOM sniffing, then strict UTF-8, then statistical detection (GBK etc.).
pub fn decode(bytes: &[u8]) -> Decoded {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        let (text, _) = UTF_8.decode_without_bom_handling(rest);
        return finish(text.into_owned(), "UTF-8", true);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let (text, _) = UTF_16LE.decode_without_bom_handling(rest);
        return finish(text.into_owned(), "UTF-16LE", true);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let (text, _) = UTF_16BE.decode_without_bom_handling(rest);
        return finish(text.into_owned(), "UTF-16BE", true);
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return finish(text.to_string(), "UTF-8", false);
    }
    let mut detector =
        chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    let encoding = detector.guess(None, chardetng::Utf8Detection::Deny);
    let (text, _) = encoding.decode_without_bom_handling(bytes);
    finish(text.into_owned(), encoding.name(), false)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Encoded {
    pub bytes: Vec<u8>,
    pub encoding: String,
    pub warning: Option<String>,
}

/// Encode `text` (any line endings) back to the file's original encoding, BOM and line ending.
pub fn encode(text: &str, encoding: &str, has_bom: bool, line_ending: LineEnding) -> Encoded {
    let normalized = if text.contains('\r') {
        text.replace("\r\n", "\n")
    } else {
        text.to_string()
    };
    let text = match line_ending {
        LineEnding::Lf => normalized,
        LineEnding::Crlf => normalized.replace('\n', "\r\n"),
    };

    let utf8 = |bom: bool| {
        let mut bytes = Vec::with_capacity(text.len() + 3);
        if bom {
            bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        }
        bytes.extend_from_slice(text.as_bytes());
        bytes
    };

    match encoding.to_ascii_uppercase().as_str() {
        "UTF-8" | "UTF8" | "" => Encoded {
            bytes: utf8(has_bom),
            encoding: "UTF-8".into(),
            warning: None,
        },
        "UTF-16LE" | "UTF-16BE" => {
            let le = encoding.eq_ignore_ascii_case("UTF-16LE");
            let mut bytes = Vec::with_capacity(text.len() * 2 + 2);
            if has_bom {
                bytes.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
            }
            for unit in text.encode_utf16() {
                bytes.extend_from_slice(&if le { unit.to_le_bytes() } else { unit.to_be_bytes() });
            }
            Encoded {
                bytes,
                encoding: if le { "UTF-16LE" } else { "UTF-16BE" }.into(),
                warning: None,
            }
        }
        _ => {
            let Some(enc) = Encoding::for_label(encoding.as_bytes()) else {
                return Encoded {
                    bytes: utf8(false),
                    encoding: "UTF-8".into(),
                    warning: Some(format!("未知编码 {encoding}，已改为 UTF-8 保存")),
                };
            };
            let (bytes, _, unmappable) = enc.encode(&text);
            if unmappable {
                Encoded {
                    bytes: utf8(false),
                    encoding: "UTF-8".into(),
                    warning: Some(format!(
                        "内容包含 {} 无法表示的字符，已改为 UTF-8 保存",
                        enc.name()
                    )),
                }
            } else {
                Encoded {
                    bytes: bytes.into_owned(),
                    encoding: enc.name().to_string(),
                    warning: None,
                }
            }
        }
    }
}

pub fn mtime_ms(path: &Path) -> Option<u64> {
    let modified = fs::metadata(path).ok()?.modified().ok()?;
    modified
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as u64)
}

pub const TEMP_SUFFIX: &str = ".mdloader-tmp";

/// Write via a temp file in the same directory + rename, so a crash never leaves a truncated file.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(dir)?;
    if let Ok(meta) = fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "文件为只读，无法保存",
            ));
        }
    }
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "untitled".into());
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!(".{file_name}.{}{nanos}{TEMP_SUFFIX}", std::process::id()));
    {
        let mut file = File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(rename_err) => {
            // e.g. the target is held open by another program on Windows: fall back to a
            // direct write rather than failing the save.
            let fallback = fs::write(path, bytes);
            let _ = fs::remove_file(&tmp);
            fallback.map_err(|_| rename_err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mdloader_textio_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn utf8_bom_and_crlf_round_trip() {
        let bytes = b"\xEF\xBB\xBF# Title\r\n\r\nBody\r\n";
        let d = decode(bytes);
        assert_eq!(d.text, "# Title\n\nBody\n");
        assert!(d.has_bom);
        assert_eq!(d.line_ending, LineEnding::Crlf);
        let e = encode(&d.text, &d.encoding, d.has_bom, d.line_ending);
        assert_eq!(e.bytes, bytes);
    }

    #[test]
    fn gbk_is_detected_and_preserved() {
        let (gbk, _, _) = encoding_rs::GBK.encode("# 中文标题\n\n这是一段使用简体中文编写的说明文字，用于测试编码识别。\n");
        let d = decode(&gbk);
        assert!(d.text.contains("中文标题"), "decoded as {}: {}", d.encoding, d.text);
        assert!(d.encoding == "GBK" || d.encoding == "gb18030", "{}", d.encoding);
        let e = encode(&d.text, &d.encoding, false, d.line_ending);
        assert_eq!(e.bytes, gbk.into_owned());
        assert!(e.warning.is_none());
    }

    #[test]
    fn unmappable_characters_fall_back_to_utf8() {
        let e = encode("emoji 😀", "GBK", false, LineEnding::Lf);
        assert_eq!(e.encoding, "UTF-8");
        assert!(e.warning.is_some());
        assert_eq!(e.bytes, "emoji 😀".as_bytes());
    }

    #[test]
    fn utf16le_round_trip() {
        let mut bytes = vec![0xFF, 0xFE];
        for u in "A\r\nB".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        let d = decode(&bytes);
        assert_eq!(d.text, "A\nB");
        assert_eq!(d.encoding, "UTF-16LE");
        let e = encode(&d.text, &d.encoding, d.has_bom, d.line_ending);
        assert_eq!(e.bytes, bytes);
    }

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_temp() {
        let dir = temp_dir("atomic");
        let file = dir.join("a.md");
        fs::write(&file, "old").unwrap();
        atomic_write(&file, b"new content").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "new content");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(TEMP_SUFFIX))
            .collect();
        assert!(leftovers.is_empty());
        let _ = fs::remove_dir_all(dir);
    }
}
