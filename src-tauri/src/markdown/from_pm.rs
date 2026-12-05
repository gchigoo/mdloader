//! TipTap JSON (edited blocks) -> comrak AST -> CommonMark text.

use super::{comrak_options, BlockKind};
use comrak::nodes::{
    AlertType, AstNode, ListDelimType, NodeAlert, NodeCode, NodeCodeBlock, NodeEmph, NodeHeading,
    NodeHtmlBlock, NodeLink, NodeList, NodeMath, NodeMathBlock, NodeStrikethrough, NodeStrong,
    NodeTable, NodeTableRow, NodeTaskItem, NodeThematicBreak, NodeValue, TableAlignment,
};
use comrak::options::ListStyleType;
use comrak::{format_commonmark, Arena};
use serde_json::Value;

type N<'a> = &'a AstNode<'a>;

fn node_type(v: &Value) -> &str {
    v.get("type").and_then(Value::as_str).unwrap_or("")
}

fn attr<'v>(v: &'v Value, key: &str) -> Option<&'v Value> {
    v.get("attrs").and_then(|a| a.get(key)).filter(|x| !x.is_null())
}

fn attr_str<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    attr(v, key).and_then(Value::as_str)
}

fn content(v: &Value) -> &[Value] {
    v.get("content")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn is_empty_paragraph(v: &Value) -> bool {
    node_type(v) == "paragraph" && content(v).is_empty()
}

/// Format one top-level block. Returns the text (without trailing newline) and its kind.
pub fn format_block(node: &Value, prev_kind: BlockKind) -> Result<(String, BlockKind), String> {
    let ty = node_type(node);
    if ty == "rawBlock" {
        let src = attr_str(node, "src").unwrap_or("");
        return Ok((src.trim_end_matches('\n').to_string(), BlockKind::Other));
    }

    // Avoid merging with a preceding list of the same marker by alternating markers.
    let mut opts = comrak_options();
    let mut ordered_delim = ListDelimType::Period;
    let kind = match ty {
        "bulletList" | "taskList" => {
            if prev_kind == BlockKind::Bullet(b'-') {
                opts.render.list_style = ListStyleType::Star;
                BlockKind::Bullet(b'*')
            } else {
                BlockKind::Bullet(b'-')
            }
        }
        "orderedList" => {
            if prev_kind == BlockKind::Ordered(b'.') {
                ordered_delim = ListDelimType::Paren;
                BlockKind::Ordered(b')')
            } else {
                BlockKind::Ordered(b'.')
            }
        }
        _ => BlockKind::Other,
    };

    let arena = Arena::new();
    let builder = Builder {
        arena: &arena,
        ordered_delim,
    };
    let Some(block) = builder.block(node) else {
        return Ok((String::new(), kind));
    };
    let doc = builder.alloc(NodeValue::Document);
    doc.append(block);

    let mut out = String::new();
    format_commonmark(doc, &opts, &mut out).map_err(|e| format!("Failed to format Markdown: {e}"))?;
    let trimmed = out.trim_start_matches('\n').trim_end_matches('\n').to_string();
    Ok((trimmed, kind))
}

struct Builder<'a> {
    arena: &'a Arena<'a>,
    ordered_delim: ListDelimType,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ctx {
    Normal,
    SingleLine,
    TableCell,
}

impl<'a> Builder<'a> {
    fn alloc(&self, value: NodeValue) -> N<'a> {
        self.arena.alloc(value.into())
    }

    fn text(&self, s: &str) -> N<'a> {
        self.alloc(NodeValue::Text(s.to_string().into()))
    }

    fn html(&self, s: &str) -> N<'a> {
        self.alloc(NodeValue::HtmlInline(s.to_string()))
    }

    fn append_blocks(&self, parent: N<'a>, blocks: &[Value]) {
        for b in blocks {
            if let Some(n) = self.block(b) {
                parent.append(n);
            }
        }
    }

    fn block(&self, v: &Value) -> Option<N<'a>> {
        match node_type(v) {
            "paragraph" => {
                let p = self.alloc(NodeValue::Paragraph);
                self.inlines(p, content(v), Ctx::Normal);
                p.first_child().map(|_| p)
            }
            "heading" => {
                let level = attr(v, "level").and_then(Value::as_u64).unwrap_or(1).clamp(1, 6) as u8;
                let h = self.alloc(NodeValue::Heading(NodeHeading::new(level)));
                self.inlines(h, content(v), Ctx::SingleLine);
                Some(h)
            }
            "blockquote" => {
                let q = self.alloc(NodeValue::BlockQuote);
                self.append_blocks(q, content(v));
                Some(q)
            }
            "githubAlert" => {
                let alert_type = match attr_str(v, "alertType").unwrap_or("NOTE").to_ascii_uppercase().as_str() {
                    "TIP" => AlertType::Tip,
                    "IMPORTANT" => AlertType::Important,
                    "WARNING" => AlertType::Warning,
                    "CAUTION" => AlertType::Caution,
                    _ => AlertType::Note,
                };
                let title = attr_str(v, "title").map(str::to_string).filter(|t| !t.is_empty());
                let a = self.alloc(NodeValue::Alert(Box::new(NodeAlert::new(alert_type, title))));
                self.append_blocks(a, content(v));
                Some(a)
            }
            "codeBlock" => {
                let lang = attr_str(v, "language").unwrap_or("").trim().to_string();
                let mut code: String = content(v)
                    .iter()
                    .filter_map(|c| c.get("text").and_then(Value::as_str))
                    .collect();
                if !code.is_empty() && !code.ends_with('\n') {
                    code.push('\n');
                }
                Some(self.alloc(NodeValue::CodeBlock(Box::new(NodeCodeBlock::fenced(lang, code)))))
            }
            "mathBlock" => {
                let latex = attr_str(v, "latex").unwrap_or("").trim_matches('\n').to_string();
                Some(self.alloc(NodeValue::MathBlock(Box::new(NodeMathBlock::new(latex)))))
            }
            "bulletList" => Some(self.list(v, false, false)),
            "orderedList" => Some(self.list(v, true, false)),
            "taskList" => Some(self.list(v, false, true)),
            "table" => self.table(v),
            "horizontalRule" => Some(self.alloc(NodeValue::ThematicBreak(NodeThematicBreak::default()))),
            "rawBlock" => {
                let mut src = attr_str(v, "src").unwrap_or("").trim_end_matches('\n').to_string();
                src.push('\n');
                Some(self.alloc(NodeValue::HtmlBlock(NodeHtmlBlock::new(src))))
            }
            _ => {
                // Unknown block with inline content: degrade to a paragraph.
                let p = self.alloc(NodeValue::Paragraph);
                self.inlines(p, content(v), Ctx::Normal);
                p.first_child().map(|_| p)
            }
        }
    }

    fn list(&self, v: &Value, ordered: bool, task: bool) -> N<'a> {
        let items = content(v);
        let tight = items.iter().all(|item| {
            let blocks: Vec<&Value> = content(item)
                .iter()
                .filter(|b| !is_empty_paragraph(b))
                .collect();
            blocks.len() <= 1
                || (blocks.len() == 2
                    && matches!(node_type(blocks[1]), "bulletList" | "orderedList" | "taskList"))
        });

        let mut nl = if ordered {
            let start = attr(v, "start").and_then(Value::as_u64).unwrap_or(1) as usize;
            NodeList::ordered(start, self.ordered_delim, tight)
        } else {
            NodeList::bullet(b'-', tight)
        };
        nl.is_task_list = task;

        let list = self.alloc(NodeValue::List(nl.clone()));
        for item in items {
            let item_value = if task {
                let checked = attr(item, "checked").and_then(Value::as_bool).unwrap_or(false);
                NodeValue::TaskItem(NodeTaskItem::new(checked.then_some('x')))
            } else {
                NodeValue::Item(nl.clone())
            };
            let it = self.alloc(item_value);
            list.append(it);

            let blocks = content(item);
            // Skip the placeholder paragraph TipTap requires before non-paragraph content.
            let skip_first = blocks.len() > 1 && is_empty_paragraph(&blocks[0]);
            let blocks = if skip_first { &blocks[1..] } else { blocks };
            self.append_blocks(it, blocks);
        }
        list
    }

    fn table(&self, v: &Value) -> Option<N<'a>> {
        let rows = content(v);
        if rows.is_empty() {
            return None;
        }
        let ncols = rows.iter().map(|r| content(r).len()).max().unwrap_or(0).max(1);
        let header_cells = content(&rows[0]);
        let alignments: Vec<TableAlignment> = (0..ncols)
            .map(|i| match header_cells.get(i).and_then(|c| attr_str(c, "textAlign")) {
                Some("left") => TableAlignment::Left,
                Some("center") => TableAlignment::Center,
                Some("right") => TableAlignment::Right,
                _ => TableAlignment::None,
            })
            .collect();

        let mut nt = NodeTable::new(alignments);
        nt.num_rows = rows.len();
        let table = self.alloc(NodeValue::Table(Box::new(nt)));
        for (ri, row) in rows.iter().enumerate() {
            let tr = self.alloc(NodeValue::TableRow(NodeTableRow::new(ri == 0)));
            table.append(tr);
            let cells = content(row);
            for ci in 0..ncols {
                let td = self.alloc(NodeValue::TableCell);
                tr.append(td);
                if let Some(cell) = cells.get(ci) {
                    let paragraphs = content(cell);
                    for (pi, para) in paragraphs.iter().enumerate() {
                        if pi > 0 {
                            td.append(self.html("<br>"));
                        }
                        self.inlines(td, content(para), Ctx::TableCell);
                    }
                }
            }
        }
        Some(table)
    }

    // -----------------------------------------------------------------------------------------
    // Inlines
    // -----------------------------------------------------------------------------------------

    fn inlines(&self, parent: N<'a>, items: &[Value], ctx: Ctx) {
        let mut leaves = flatten_leaves(items);
        // A trailing hard break is meaningless and would serialise as a literal backslash.
        while matches!(leaves.last().map(|l| &l.kind), Some(LeafKind::HardBreak)) {
            leaves.pop();
        }
        let leaves = hoist_emphasis_whitespace(leaves);

        let mut stack: Vec<(MarkK, N<'a>)> = Vec::new();
        for leaf in leaves {
            let mut want = leaf.marks.clone();
            want.sort_by_key(MarkK::rank);
            want.dedup();

            let mut keep = 0;
            while keep < stack.len() && want.contains(&stack[keep].0) {
                keep += 1;
            }
            while stack.len() > keep {
                if let Some((mark, container)) = stack.pop() {
                    if mark == MarkK::Underline {
                        container.append(self.html("</u>"));
                    }
                }
            }
            for mark in want {
                if stack.iter().any(|(m, _)| *m == mark) {
                    continue;
                }
                let top = stack.last().map(|s| s.1).unwrap_or(parent);
                match &mark {
                    MarkK::Underline => {
                        top.append(self.html("<u>"));
                        stack.push((mark, top));
                    }
                    MarkK::Bold => {
                        let c = self.alloc(NodeValue::Strong(NodeStrong::default()));
                        top.append(c);
                        stack.push((mark, c));
                    }
                    MarkK::Italic => {
                        let c = self.alloc(NodeValue::Emph(NodeEmph::default()));
                        top.append(c);
                        stack.push((mark, c));
                    }
                    MarkK::Strike => {
                        let c = self.alloc(NodeValue::Strikethrough(NodeStrikethrough::default()));
                        top.append(c);
                        stack.push((mark, c));
                    }
                    MarkK::Link { href, title } => {
                        let c = self.alloc(NodeValue::Link(Box::new(NodeLink::new(
                            href.clone(),
                            title.clone(),
                        ))));
                        top.append(c);
                        stack.push((mark, c));
                    }
                }
            }

            let top = stack.last().map(|s| s.1).unwrap_or(parent);
            self.append_leaf(top, leaf.kind, ctx);
        }
        while let Some((mark, container)) = stack.pop() {
            if mark == MarkK::Underline {
                container.append(self.html("</u>"));
            }
        }
    }

    fn append_leaf(&self, parent: N<'a>, kind: LeafKind, ctx: Ctx) {
        match kind {
            LeafKind::Text(text) => {
                let mut first = true;
                for piece in text.split('\n') {
                    if !first {
                        if ctx == Ctx::Normal {
                            parent.append(self.alloc(NodeValue::SoftBreak));
                        } else {
                            parent.append(self.text(" "));
                        }
                    }
                    first = false;
                    if !piece.is_empty() {
                        parent.append(self.text(piece));
                    }
                }
            }
            LeafKind::Code(code) => {
                parent.append(self.alloc(NodeValue::Code(NodeCode::new(code))));
            }
            LeafKind::Image { url, title, alt } => {
                let img = self.alloc(NodeValue::Image(Box::new(NodeLink::new(url, title))));
                if !alt.is_empty() {
                    img.append(self.text(&alt));
                }
                parent.append(img);
            }
            LeafKind::HardBreak => {
                if ctx == Ctx::Normal {
                    parent.append(self.alloc(NodeValue::LineBreak));
                } else if ctx == Ctx::TableCell {
                    parent.append(self.html("<br>"));
                } else {
                    parent.append(self.text(" "));
                }
            }
            LeafKind::Math(latex) => {
                parent.append(self.alloc(NodeValue::Math(NodeMath::new(latex, false))));
            }
            LeafKind::Raw(src) => parent.append(self.html(&src)),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
enum MarkK {
    Link { href: String, title: String },
    Bold,
    Italic,
    Strike,
    Underline,
}

impl MarkK {
    fn rank(&self) -> u8 {
        match self {
            MarkK::Link { .. } => 0,
            MarkK::Bold => 1,
            MarkK::Italic => 2,
            MarkK::Strike => 3,
            MarkK::Underline => 4,
        }
    }

    fn is_emphasis(&self) -> bool {
        matches!(self, MarkK::Bold | MarkK::Italic | MarkK::Strike)
    }
}

#[derive(Debug, Clone)]
enum LeafKind {
    Text(String),
    Code(String),
    Image { url: String, title: String, alt: String },
    HardBreak,
    Math(String),
    Raw(String),
}

#[derive(Debug, Clone)]
struct Leaf {
    kind: LeafKind,
    marks: Vec<MarkK>,
}

fn parse_marks(v: &Value) -> (Vec<MarkK>, bool) {
    let mut marks = Vec::new();
    let mut code = false;
    if let Some(list) = v.get("marks").and_then(Value::as_array) {
        for m in list {
            match node_type(m) {
                "bold" => marks.push(MarkK::Bold),
                "italic" => marks.push(MarkK::Italic),
                "strike" => marks.push(MarkK::Strike),
                "underline" => marks.push(MarkK::Underline),
                "code" => code = true,
                "link" => marks.push(MarkK::Link {
                    href: attr_str(m, "href").unwrap_or("").to_string(),
                    title: attr_str(m, "title").unwrap_or("").to_string(),
                }),
                _ => {}
            }
        }
    }
    (marks, code)
}

fn flatten_leaves(items: &[Value]) -> Vec<Leaf> {
    let mut leaves = Vec::new();
    for item in items {
        let (marks, code) = parse_marks(item);
        let kind = match node_type(item) {
            "text" => {
                let text = item.get("text").and_then(Value::as_str).unwrap_or("").to_string();
                if text.is_empty() {
                    continue;
                }
                if code {
                    LeafKind::Code(text)
                } else {
                    LeafKind::Text(text)
                }
            }
            "image" => LeafKind::Image {
                url: attr_str(item, "rawSrc")
                    .filter(|s| !s.is_empty())
                    .or_else(|| attr_str(item, "src"))
                    .unwrap_or("")
                    .to_string(),
                title: attr_str(item, "title").unwrap_or("").to_string(),
                alt: attr_str(item, "alt").unwrap_or("").to_string(),
            },
            "hardBreak" => LeafKind::HardBreak,
            "inlineMath" => LeafKind::Math(attr_str(item, "latex").unwrap_or("").to_string()),
            "rawInline" => LeafKind::Raw(attr_str(item, "src").unwrap_or("").to_string()),
            _ => match item.get("text").and_then(Value::as_str) {
                Some(t) if !t.is_empty() => LeafKind::Text(t.to_string()),
                _ => continue,
            },
        };
        leaves.push(Leaf { kind, marks });
    }
    leaves
}

/// Move whitespace at the edges of an emphasis run outside the delimiters so CommonMark
/// flanking rules still recognise the emphasis (`**word **` would not parse as bold).
fn hoist_emphasis_whitespace(leaves: Vec<Leaf>) -> Vec<Leaf> {
    let has = |leaf: Option<&Leaf>, m: &MarkK| leaf.is_some_and(|l| l.marks.contains(m));
    let mut out = Vec::with_capacity(leaves.len());
    for i in 0..leaves.len() {
        let leaf = &leaves[i];
        let LeafKind::Text(text) = &leaf.kind else {
            out.push(leaf.clone());
            continue;
        };
        let prev = if i > 0 { leaves.get(i - 1) } else { None };
        let next = leaves.get(i + 1);

        let strip_lead: Vec<MarkK> = leaf
            .marks
            .iter()
            .filter(|m| m.is_emphasis() && !has(prev, m))
            .cloned()
            .collect();
        let strip_trail: Vec<MarkK> = leaf
            .marks
            .iter()
            .filter(|m| m.is_emphasis() && !has(next, m))
            .cloned()
            .collect();
        if strip_lead.is_empty() && strip_trail.is_empty() {
            out.push(leaf.clone());
            continue;
        }

        let core = text.trim();
        if core.is_empty() {
            let mut marks = leaf.marks.clone();
            marks.retain(|m| !strip_lead.contains(m) && !strip_trail.contains(m));
            out.push(Leaf {
                kind: LeafKind::Text(text.clone()),
                marks,
            });
            continue;
        }
        let lead_len = text.len() - text.trim_start().len();
        let trail_start = text.trim_end().len();
        let lead = &text[..lead_len];
        let trail = &text[trail_start..];

        if !lead.is_empty() {
            let mut marks = leaf.marks.clone();
            marks.retain(|m| !strip_lead.contains(m));
            out.push(Leaf {
                kind: LeafKind::Text(lead.to_string()),
                marks,
            });
        }
        out.push(Leaf {
            kind: LeafKind::Text(core.to_string()),
            marks: leaf.marks.clone(),
        });
        if !trail.is_empty() {
            let mut marks = leaf.marks.clone();
            marks.retain(|m| !strip_trail.contains(m));
            out.push(Leaf {
                kind: LeafKind::Text(trail.to_string()),
                marks,
            });
        }
    }
    out
}
