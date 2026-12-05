//! Markdown <-> ProseMirror (TipTap) JSON conversion, powered by `comrak`.
//!
//! Design:
//! * `parse_markdown` turns Markdown into the TipTap document JSON and remembers the original
//!   source text of every top-level block in a [`DocStore`].
//! * When saving, the frontend sends each top-level block either as `{ "ref": n }` (the block is
//!   untouched, detected by ProseMirror node identity) or as `{ "node": <json> }` (edited/new).
//! * Untouched blocks are written back byte-for-byte from the original text; only edited blocks
//!   are re-generated through comrak's CommonMark formatter (which handles escaping correctly).

mod from_pm;
mod pm;
mod store;
mod to_pm;

#[cfg(test)]
mod tests;

use comrak::options::ListStyleType;
use comrak::Options;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use pm::PmNode;
pub use store::{DocStore, StoredDoc};

/// Kind of a top-level block, used to avoid two adjacent lists merging into one on save.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockKind {
    Bullet(u8),
    Ordered(u8),
    Other,
}

/// comrak options shared by parsing and formatting.
pub fn comrak_options() -> Options<'static> {
    let mut opts = Options::default();
    opts.extension.strikethrough = true;
    opts.extension.table = true;
    opts.extension.autolink = true;
    opts.extension.tasklist = true;
    opts.extension.footnotes = true;
    opts.extension.front_matter_delimiter = Some("---".to_string());
    opts.extension.alerts = true;
    opts.extension.math_dollars = true;
    opts.extension.math_dollars_block = true;
    opts.parse.leave_footnote_definitions = true;
    opts.render.width = 0;
    opts.render.list_style = ListStyleType::Dash;
    opts.render.prefer_fenced = true;
    opts
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedDoc {
    pub doc_id: u64,
    pub doc: PmNode,
    /// `block_refs[i]` is the source block that produced `doc.content[i]`. Several consecutive
    /// editor blocks may share one ref; the frontend sends a single `{ref}` for such a group
    /// only when every block in it is unchanged.
    pub block_refs: Vec<Option<u32>>,
}

/// One top-level block sent back from the editor.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum BlockInput {
    Ref {
        #[serde(rename = "ref")]
        seq: u32,
    },
    Node {
        node: Value,
    },
}

pub const STALE_DOC_ERROR: &str = "STALE_DOC";

pub fn normalize_newlines(text: &str) -> String {
    if text.contains('\r') {
        text.replace("\r\n", "\n").replace('\r', "\n")
    } else {
        text.to_string()
    }
}

/// Parse Markdown into TipTap JSON and register the source in `store`.
pub fn parse_markdown(store: &DocStore, text: &str) -> ParsedDoc {
    let normalized = normalize_newlines(text);
    let converted = to_pm::convert(&normalized);
    let doc_id = store.insert(StoredDoc {
        text: normalized,
        ranges: converted.ranges,
        kinds: converted.kinds,
    });
    ParsedDoc {
        doc_id,
        doc: converted.doc,
        block_refs: converted.block_refs,
    }
}

fn ensure_blank_line(out: &mut String) {
    if out.is_empty() || out.ends_with("\n\n") {
        return;
    }
    if out.ends_with('\n') {
        out.push('\n');
    } else {
        out.push_str("\n\n");
    }
}

fn lists_would_merge(a: BlockKind, b: BlockKind) -> bool {
    matches!(
        (a, b),
        (BlockKind::Bullet(x), BlockKind::Bullet(y)) | (BlockKind::Ordered(x), BlockKind::Ordered(y)) if x == y
    )
}

/// Assemble Markdown from editor blocks. `stored` is the source registered at parse time.
pub fn serialize_blocks(stored: Option<&StoredDoc>, blocks: &[BlockInput]) -> Result<String, String> {
    let mut out = String::new();
    // (source seq if the previous block was a verbatim ref, kind of previous block)
    let mut prev: Option<(Option<u32>, BlockKind)> = None;

    for block in blocks {
        match block {
            BlockInput::Ref { seq } => {
                let doc = stored.ok_or_else(|| STALE_DOC_ERROR.to_string())?;
                let index = *seq as usize;
                let &(start, end) = doc
                    .ranges
                    .get(index)
                    .ok_or_else(|| STALE_DOC_ERROR.to_string())?;
                let kind = doc.kinds.get(index).copied().unwrap_or(BlockKind::Other);
                if let Some((prev_seq, prev_kind)) = prev {
                    let adjacent = prev_seq.is_some_and(|p| p + 1 == *seq);
                    if !adjacent {
                        ensure_blank_line(&mut out);
                        if lists_would_merge(prev_kind, kind) {
                            out.push_str("<!-- end list -->\n\n");
                        }
                    }
                }
                out.push_str(&doc.text[start..end]);
                prev = Some((Some(*seq), kind));
            }
            BlockInput::Node { node } => {
                let prev_kind = prev.map(|p| p.1).unwrap_or(BlockKind::Other);
                let (text, kind) = from_pm::format_block(node, prev_kind)?;
                if text.trim().is_empty() {
                    continue;
                }
                if prev.is_some() {
                    ensure_blank_line(&mut out);
                }
                out.push_str(&text);
                out.push('\n');
                prev = Some((None, kind));
            }
        }
    }

    // Keep the original file tail (e.g. missing final newline) when the last block is the
    // untouched original last block; otherwise normalise to a single trailing newline.
    let keeps_original_tail = match (prev, stored) {
        (Some((Some(seq), _)), Some(doc)) => seq as usize + 1 == doc.ranges.len(),
        _ => false,
    };
    if !keeps_original_tail && !out.is_empty() {
        let trimmed_len = out.trim_end_matches('\n').len();
        out.truncate(trimmed_len);
        out.push('\n');
    }
    Ok(out)
}
