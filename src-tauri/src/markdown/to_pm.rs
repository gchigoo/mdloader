//! comrak AST -> TipTap JSON.

use super::pm::{Attrs, LinkAttrs, PmMark, PmNode};
use super::{comrak_options, BlockKind};
use comrak::nodes::{AlertType, AstNode, ListDelimType, ListType, NodeValue, TableAlignment};
use comrak::{parse_document, Arena};

pub struct ConvertResult {
    pub doc: PmNode,
    pub block_refs: Vec<Option<u32>>,
    pub ranges: Vec<(usize, usize)>,
    pub kinds: Vec<BlockKind>,
}

struct Source<'t> {
    text: &'t str,
    /// Byte offset of the start of each line (1-based line `n` starts at `line_starts[n - 1]`).
    line_starts: Vec<usize>,
}

impl<'t> Source<'t> {
    fn new(text: &'t str) -> Self {
        let mut line_starts = vec![0];
        line_starts.extend(memchr_newlines(text.as_bytes()));
        Self { text, line_starts }
    }

    fn line_count(&self) -> usize {
        // A trailing newline does not start a real line.
        if self.text.ends_with('\n') {
            self.line_starts.len() - 1
        } else {
            self.line_starts.len()
        }
    }

    fn line_start(&self, line: usize) -> usize {
        if line == 0 {
            return 0;
        }
        self.line_starts
            .get(line - 1)
            .copied()
            .unwrap_or(self.text.len())
    }

    fn line(&self, line: usize) -> &'t str {
        let start = self.line_start(line);
        let end = self.line_start(line + 1).min(self.text.len());
        self.text[start..end].trim_end_matches('\n')
    }

    /// Text of lines `a..=b`, without the final newline.
    fn lines(&self, a: usize, b: usize) -> &'t str {
        let start = self.line_start(a);
        let end = self.line_start(b + 1).min(self.text.len());
        self.text[start..end].trim_end_matches('\n')
    }

    fn non_blank_range(&self, from: usize, to: usize) -> Option<(usize, usize)> {
        if from == 0 || from > to {
            return None;
        }
        let to = to.min(self.line_count());
        let first = (from..=to).find(|&l| !self.line(l).trim().is_empty())?;
        let last = (first..=to)
            .rev()
            .find(|&l| !self.line(l).trim().is_empty())?;
        Some((first, last))
    }
}

fn memchr_newlines(bytes: &[u8]) -> impl Iterator<Item = usize> + '_ {
    bytes
        .iter()
        .enumerate()
        .filter(|(_, b)| **b == b'\n')
        .map(|(i, _)| i + 1)
}

enum Segment<'a> {
    Node(&'a AstNode<'a>),
    Raw(String),
}

struct Item<'a> {
    start_line: Option<usize>,
    segment: Segment<'a>,
}

pub fn convert(text: &str) -> ConvertResult {
    let arena = Arena::new();
    let opts = comrak_options();
    let root = parse_document(&arena, text, &opts);
    let src = Source::new(text);

    let mut top: Vec<&AstNode> = root.children().collect();
    top.sort_by_key(|n| n.data.borrow().sourcepos.start.line);

    // Interleave AST nodes with "uncovered" source (e.g. link reference definitions) so that no
    // text from the original file is ever dropped.
    let mut items: Vec<Item> = Vec::with_capacity(top.len());
    let mut prev_end = 0usize;
    for node in top {
        let sp = node.data.borrow().sourcepos;
        if sp.start.line == 0 {
            items.push(Item {
                start_line: None,
                segment: Segment::Node(node),
            });
            continue;
        }
        if let Some((a, b)) = src.non_blank_range(prev_end + 1, sp.start.line.saturating_sub(1)) {
            items.push(Item {
                start_line: Some(a),
                segment: Segment::Raw(src.lines(a, b).to_string()),
            });
        }
        items.push(Item {
            start_line: Some(sp.start.line),
            segment: Segment::Node(node),
        });
        prev_end = prev_end.max(sp.end.line.max(sp.start.line));
    }
    if let Some((a, b)) = src.non_blank_range(prev_end + 1, src.line_count()) {
        items.push(Item {
            start_line: Some(a),
            segment: Segment::Raw(src.lines(a, b).to_string()),
        });
    }

    // Byte ranges: every positioned item runs until the next positioned item starts.
    let positioned: Vec<usize> = items
        .iter()
        .enumerate()
        .filter_map(|(i, it)| it.start_line.map(|_| i))
        .collect();
    let mut seq_of_item: Vec<Option<u32>> = vec![None; items.len()];
    let mut ranges = Vec::with_capacity(positioned.len());
    let mut kinds = Vec::with_capacity(positioned.len());
    for (k, &item_index) in positioned.iter().enumerate() {
        let start = if k == 0 {
            0
        } else {
            src.line_start(items[item_index].start_line.unwrap_or(0))
        };
        let end = positioned
            .get(k + 1)
            .map(|&next| src.line_start(items[next].start_line.unwrap_or(0)))
            .unwrap_or(text.len());
        seq_of_item[item_index] = Some(ranges.len() as u32);
        ranges.push((start, end.max(start)));
        kinds.push(match &items[item_index].segment {
            Segment::Node(node) => block_kind(node),
            Segment::Raw(_) => BlockKind::Other,
        });
    }

    let mut content = Vec::with_capacity(items.len());
    let mut block_refs = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let blocks = match &item.segment {
            Segment::Node(node) => convert_block(node, &src),
            Segment::Raw(raw) => vec![raw_block(classify_raw(raw), raw.clone())],
        };
        // A source block may map to several editor blocks (e.g. a mixed task/plain list); all of
        // them share its ref and are only written verbatim if the whole group is untouched.
        for block in blocks {
            block_refs.push(seq_of_item[i]);
            content.push(block);
        }
    }

    if content.is_empty() {
        content.push(PmNode::new("paragraph"));
        block_refs.push(None);
    }

    ConvertResult {
        doc: PmNode::new("doc").with_content(content),
        block_refs,
        ranges,
        kinds,
    }
}

fn block_kind(node: &AstNode) -> BlockKind {
    match &node.data.borrow().value {
        NodeValue::List(l) => match l.list_type {
            ListType::Bullet => BlockKind::Bullet(l.bullet_char),
            ListType::Ordered => BlockKind::Ordered(match l.delimiter {
                ListDelimType::Period => b'.',
                ListDelimType::Paren => b')',
            }),
        },
        _ => BlockKind::Other,
    }
}

fn classify_raw(raw: &str) -> &'static str {
    if raw.trim().is_empty() {
        return "markdown";
    }
    let arena = Arena::new();
    let opts = comrak_options();
    if parse_document(&arena, raw, &opts).first_child().is_none() {
        "definitions"
    } else {
        "markdown"
    }
}

fn raw_block(kind: &'static str, src: String) -> PmNode {
    PmNode::new("rawBlock").with_attrs(Attrs::RawBlock { kind, src })
}

fn paragraph(content: Vec<PmNode>) -> PmNode {
    PmNode::new("paragraph").with_content(content)
}

fn ensure_blocks(mut blocks: Vec<PmNode>) -> Vec<PmNode> {
    if blocks.is_empty() {
        blocks.push(paragraph(Vec::new()));
    }
    blocks
}

fn strip_leading_spaces(s: &str, max: usize) -> &str {
    let mut i = 0;
    let bytes = s.as_bytes();
    while i < max && i < bytes.len() && bytes[i] == b' ' {
        i += 1;
    }
    &s[i..]
}

fn strip_blockquote_prefix(s: &str) -> &str {
    let after_indent = strip_leading_spaces(s, 3);
    if let Some(rest) = after_indent.strip_prefix('>') {
        if let Some(r) = rest.strip_prefix(' ').or_else(|| rest.strip_prefix('\t')) {
            r
        } else {
            rest
        }
    } else {
        s
    }
}

fn strip_list_marker_and_indent(s: &str, is_task: bool) -> Option<&str> {
    let after_indent = strip_leading_spaces(s, 3);
    let bytes = after_indent.as_bytes();
    let after_marker = if matches!(bytes.first(), Some(b'-' | b'*' | b'+'))
        && matches!(bytes.get(1), Some(b' ' | b'\t'))
    {
        &after_indent[2..]
    } else {
        let digits = bytes
            .iter()
            .take(9)
            .take_while(|b| b.is_ascii_digit())
            .count();
        if digits > 0
            && matches!(bytes.get(digits), Some(b'.' | b')'))
            && matches!(bytes.get(digits + 1), Some(b' ' | b'\t'))
        {
            &after_indent[digits + 2..]
        } else {
            return None;
        }
    };
    let rest = after_marker.trim_start_matches([' ', '\t']);
    if is_task {
        if let Some(after_task) = rest
            .strip_prefix("[ ]")
            .or_else(|| rest.strip_prefix("[x]"))
            .or_else(|| rest.strip_prefix("[X]"))
        {
            return Some(after_task.strip_prefix([' ', '\t']).unwrap_or(after_task));
        }
    }
    Some(rest)
}

fn strip_container_prefixes(container: &AstNode, line_no: usize, raw_line: &str) -> String {
    let mut chain = Vec::new();
    let mut cur = Some(container);
    while let Some(n) = cur {
        if !matches!(n.data.borrow().value, NodeValue::Document) {
            chain.push(n);
        }
        cur = n.parent();
    }
    chain.reverse();

    let mut s = raw_line;
    for anc in chain {
        let data = anc.data.borrow();
        let sp = data.sourcepos;
        match &data.value {
            NodeValue::BlockQuote | NodeValue::Alert(_) | NodeValue::MultilineBlockQuote(_) => {
                s = strip_blockquote_prefix(s);
            }
            NodeValue::Item(nl) => {
                if line_no == sp.start.line {
                    if let Some(stripped) = strip_list_marker_and_indent(s, false) {
                        s = stripped;
                        continue;
                    }
                }
                let indent = nl.marker_offset + nl.padding.max(2);
                s = strip_leading_spaces(s, indent);
            }
            NodeValue::TaskItem(_) => {
                let indent = anc
                    .parent()
                    .and_then(|p| match &p.data.borrow().value {
                        NodeValue::List(nl) => Some(nl.marker_offset + nl.padding.max(2)),
                        _ => None,
                    })
                    .unwrap_or(2);
                if line_no == sp.start.line {
                    if let Some(stripped) = strip_list_marker_and_indent(s, true) {
                        s = stripped;
                        continue;
                    }
                }
                s = strip_leading_spaces(s, indent);
            }
            _ => {}
        }
    }
    s.to_string()
}

fn extract_container_gap(container: &AstNode, src: &Source, from: usize, to: usize) -> Option<PmNode> {
    if from == 0 || from > to {
        return None;
    }
    let to = to.min(src.line_count());
    let mut stripped: Vec<String> = (from..=to)
        .map(|l| strip_container_prefixes(container, l, src.line(l)))
        .collect();
    while stripped.first().is_some_and(|l| l.trim().is_empty()) {
        stripped.remove(0);
    }
    while stripped.last().is_some_and(|l| l.trim().is_empty()) {
        stripped.pop();
    }
    if stripped.is_empty() {
        return None;
    }
    let gap = stripped.join("\n");
    Some(raw_block(classify_raw(&gap), gap))
}

fn child_blocks<'a>(node: &'a AstNode<'a>, src: &Source) -> Vec<PmNode> {
    let (content_start, content_end) = {
        let data = node.data.borrow();
        let sp = data.sourcepos;
        if sp.start.line == 0 {
            return node.children().flat_map(|c| convert_block(c, src)).collect();
        }
        match &data.value {
            NodeValue::BlockQuote | NodeValue::Item(_) | NodeValue::TaskItem(_) => {
                (sp.start.line, sp.end.line.max(sp.start.line))
            }
            NodeValue::Alert(_) => (sp.start.line + 1, sp.end.line.max(sp.start.line)),
            NodeValue::MultilineBlockQuote(_) => {
                (sp.start.line + 1, sp.end.line.saturating_sub(1))
            }
            _ => return node.children().flat_map(|c| convert_block(c, src)).collect(),
        }
    };

    let mut children: Vec<&AstNode> = node.children().collect();
    if children.iter().any(|c| c.data.borrow().sourcepos.start.line == 0) {
        return children.into_iter().flat_map(|c| convert_block(c, src)).collect();
    }
    children.sort_by_key(|c| c.data.borrow().sourcepos.start.line);

    let mut out = Vec::new();
    let mut prev_end = content_start.saturating_sub(1);
    for child in children {
        let sp = child.data.borrow().sourcepos;
        if let Some(raw) = extract_container_gap(node, src, prev_end + 1, sp.start.line.saturating_sub(1)) {
            out.push(raw);
        }
        out.extend(convert_block(child, src));
        prev_end = prev_end.max(sp.end.line.max(sp.start.line));
    }
    if let Some(raw) = extract_container_gap(node, src, prev_end + 1, content_end) {
        out.push(raw);
    }
    out
}

fn source_slice(node: &AstNode, src: &Source) -> Option<String> {
    let sp = node.data.borrow().sourcepos;
    if sp.start.line == 0 {
        return None;
    }
    let end_line = sp.end.line.max(sp.start.line);
    Some(src.lines(sp.start.line, end_line).trim_end().to_string())
}

fn math_block(literal: &str) -> PmNode {
    PmNode::new("mathBlock").with_attrs(Attrs::Math {
        latex: literal.trim_matches('\n').to_string(),
    })
}

fn convert_block<'a>(node: &'a AstNode<'a>, src: &Source) -> Vec<PmNode> {
    let data = node.data.borrow();
    match &data.value {
        NodeValue::Paragraph => {
            if let Some(only) = node.first_child().filter(|c| c.next_sibling().is_none()) {
                if let NodeValue::Math(m) = &only.data.borrow().value {
                    if m.display_math {
                        return vec![math_block(&m.literal)];
                    }
                }
            }
            vec![paragraph(inlines(node, InlineCtx::Normal))]
        }
        NodeValue::Heading(h) => vec![PmNode::new("heading")
            .with_attrs(Attrs::Heading {
                level: h.level.clamp(1, 6),
            })
            .with_content(inlines(node, InlineCtx::SingleLine))],
        NodeValue::BlockQuote | NodeValue::MultilineBlockQuote(_) => {
            vec![PmNode::new("blockquote").with_content(ensure_blocks(child_blocks(node, src)))]
        }
        NodeValue::Alert(alert) => {
            let alert_type = match alert.alert_type {
                AlertType::Tip => "TIP",
                AlertType::Important => "IMPORTANT",
                AlertType::Warning => "WARNING",
                AlertType::Caution => "CAUTION",
                _ => "NOTE",
            };
            vec![PmNode::new("githubAlert")
                .with_attrs(Attrs::Alert {
                    alert_type,
                    title: alert.title.clone(),
                })
                .with_content(ensure_blocks(child_blocks(node, src)))]
        }
        NodeValue::List(list) => convert_list(node, list.list_type, list.start, src),
        NodeValue::Item(_) | NodeValue::TaskItem(_) => child_blocks(node, src),
        NodeValue::CodeBlock(cb) => {
            let language = cb.info.split_whitespace().next().map(str::to_string);
            let code = cb.literal.strip_suffix('\n').unwrap_or(&cb.literal);
            let content = if code.is_empty() {
                Vec::new()
            } else {
                vec![PmNode::text(code.to_string(), Vec::new())]
            };
            vec![PmNode::new("codeBlock")
                .with_attrs(Attrs::CodeBlock { language })
                .with_content(content)]
        }
        NodeValue::MathBlock(mb) => vec![math_block(&mb.literal)],
        NodeValue::HtmlBlock(h) => {
            vec![raw_block("html", h.literal.trim_end_matches('\n').to_string())]
        }
        NodeValue::ThematicBreak(_) => vec![PmNode::new("horizontalRule")],
        NodeValue::Table(table) => vec![convert_table(node, &table.alignments)],
        NodeValue::FrontMatter(fm) => vec![raw_block("frontMatter", fm.trim_end().to_string())],
        NodeValue::FootnoteDefinition(_) => {
            let text = source_slice(node, src).unwrap_or_else(|| node.collect_text());
            vec![raw_block("footnote", text)]
        }
        NodeValue::Document => child_blocks(node, src),
        _ => match source_slice(node, src) {
            Some(text) => vec![raw_block("markdown", text)],
            None => {
                let text = node.collect_text();
                if text.trim().is_empty() {
                    Vec::new()
                } else {
                    vec![paragraph(vec![PmNode::text(text, Vec::new())])]
                }
            }
        },
    }
}

fn convert_list<'a>(
    node: &'a AstNode<'a>,
    list_type: ListType,
    start: usize,
    src: &Source,
) -> Vec<PmNode> {
    // GFM allows task and non-task items in one list; the editor needs separate list nodes.
    let mut groups: Vec<(bool, Vec<&AstNode>)> = Vec::new();
    for item in node.children() {
        let is_task = matches!(item.data.borrow().value, NodeValue::TaskItem(_));
        match groups.last_mut() {
            Some((task, items)) if *task == is_task => items.push(item),
            _ => groups.push((is_task, vec![item])),
        }
    }

    let mut offset = 0usize;
    let mut out = Vec::with_capacity(groups.len());
    for (is_task, items) in groups {
        let count = items.len();
        if is_task {
            let content = items
                .iter()
                .map(|item| {
                    let checked = matches!(
                        &item.data.borrow().value,
                        NodeValue::TaskItem(t) if t.symbol.is_some()
                    );
                    PmNode::new("taskItem")
                        .with_attrs(Attrs::TaskItem { checked })
                        .with_content(item_blocks(item, src))
                })
                .collect();
            out.push(PmNode::new("taskList").with_content(content));
        } else {
            let content = items
                .iter()
                .map(|item| PmNode::new("listItem").with_content(item_blocks(item, src)))
                .collect();
            out.push(match list_type {
                ListType::Ordered => PmNode::new("orderedList")
                    .with_attrs(Attrs::OrderedList {
                        start: start + offset,
                    })
                    .with_content(content),
                ListType::Bullet => PmNode::new("bulletList").with_content(content),
            });
        }
        offset += count;
    }
    out
}

fn item_blocks<'a>(item: &'a AstNode<'a>, src: &Source) -> Vec<PmNode> {
    let mut blocks = child_blocks(item, src);
    // TipTap list items require a leading paragraph.
    if blocks.first().map(|b| b.ty) != Some("paragraph") {
        blocks.insert(0, paragraph(Vec::new()));
    }
    blocks
}

fn convert_table<'a>(node: &'a AstNode<'a>, alignments: &[TableAlignment]) -> PmNode {
    let rows = node
        .children()
        .map(|row| {
            let header = matches!(&row.data.borrow().value, NodeValue::TableRow(r) if r.header);
            let cells = row
                .children()
                .enumerate()
                .map(|(col, cell)| {
                    let text_align = match alignments.get(col) {
                        Some(TableAlignment::Left) => Some("left"),
                        Some(TableAlignment::Center) => Some("center"),
                        Some(TableAlignment::Right) => Some("right"),
                        _ => None,
                    };
                    PmNode::new(if header { "tableHeader" } else { "tableCell" })
                        .with_attrs(Attrs::Cell {
                            colspan: 1,
                            rowspan: 1,
                            text_align,
                        })
                        .with_content(vec![paragraph(inlines(cell, InlineCtx::TableCell))])
                })
                .collect();
            PmNode::new("tableRow").with_content(cells)
        })
        .collect();
    PmNode::new("table").with_content(rows)
}

// ---------------------------------------------------------------------------------------------
// Inlines
// ---------------------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum InlineCtx {
    Normal,
    SingleLine,
    TableCell,
}

#[derive(Clone, PartialEq, Eq, Debug)]
enum Mark {
    Link { href: String, title: Option<String> },
    Bold,
    Italic,
    Strike,
    Underline,
    Code,
}

impl Mark {
    fn rank(&self) -> u8 {
        match self {
            Mark::Link { .. } => 0,
            Mark::Bold => 1,
            Mark::Italic => 2,
            Mark::Strike => 3,
            Mark::Underline => 4,
            Mark::Code => 5,
        }
    }

    fn to_pm(&self) -> PmMark {
        let (ty, attrs) = match self {
            Mark::Link { href, title } => (
                "link",
                Some(LinkAttrs {
                    href: href.clone(),
                    title: title.clone(),
                }),
            ),
            Mark::Bold => ("bold", None),
            Mark::Italic => ("italic", None),
            Mark::Strike => ("strike", None),
            Mark::Underline => ("underline", None),
            Mark::Code => ("code", None),
        };
        PmMark { ty, attrs }
    }
}

enum Inline {
    Text { text: String, marks: Vec<Mark> },
    Node(PmNode),
}

struct InlineBuf {
    items: Vec<Inline>,
    ctx: InlineCtx,
}

impl InlineBuf {
    fn push_text(&mut self, text: &str, marks: &[Mark]) {
        if text.is_empty() {
            return;
        }
        if let Some(Inline::Text {
            text: last,
            marks: last_marks,
        }) = self.items.last_mut()
        {
            if last_marks.as_slice() == marks {
                last.push_str(text);
                return;
            }
        }
        self.items.push(Inline::Text {
            text: text.to_string(),
            marks: marks.to_vec(),
        });
    }

    fn push_node(&mut self, mut node: PmNode, marks: &[Mark]) {
        node.marks = marks
            .iter()
            .filter(|m| **m != Mark::Code)
            .map(Mark::to_pm)
            .collect();
        self.items.push(Inline::Node(node));
    }

    fn finish(self) -> Vec<PmNode> {
        self.items
            .into_iter()
            .map(|item| match item {
                Inline::Text { text, marks } => {
                    PmNode::text(text, marks.iter().map(Mark::to_pm).collect())
                }
                Inline::Node(n) => n,
            })
            .collect()
    }
}

fn inlines<'a>(node: &'a AstNode<'a>, ctx: InlineCtx) -> Vec<PmNode> {
    let mut buf = InlineBuf {
        items: Vec::new(),
        ctx,
    };
    collect_children(node, &[], &mut buf);
    buf.finish()
}

fn with_mark(marks: &[Mark], mark: Mark) -> Vec<Mark> {
    let mut next = marks.to_vec();
    if !next.contains(&mark) {
        next.push(mark);
        next.sort_by_key(Mark::rank);
    }
    next
}

fn html_tag_mark(tag: &str) -> Option<(bool, Mark)> {
    let t = tag.trim().to_ascii_lowercase();
    let (closing, name) = match t.strip_prefix("</") {
        Some(rest) => (true, rest.trim_end_matches('>').trim()),
        None => (false, t.strip_prefix('<')?.trim_end_matches('>').trim()),
    };
    let mark = match name {
        "u" | "ins" => Mark::Underline,
        "s" | "del" | "strike" => Mark::Strike,
        "b" | "strong" => Mark::Bold,
        "i" | "em" => Mark::Italic,
        _ => return None,
    };
    Some((closing, mark))
}

fn is_br_tag(tag: &str) -> bool {
    let compact: String = tag
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_ascii_lowercase();
    compact == "<br>" || compact == "<br/>"
}

fn raw_inline(src: String) -> PmNode {
    PmNode::new("rawInline").with_attrs(Attrs::RawInline { src })
}

fn collect_children<'a>(node: &'a AstNode<'a>, marks: &[Mark], buf: &mut InlineBuf) {
    // Inline HTML like `<u>x</u>` arrives as sibling open/close tags.
    let mut html_marks: Vec<Mark> = Vec::new();
    for child in node.children() {
        let merged;
        let effective: &[Mark] = if html_marks.is_empty() {
            marks
        } else {
            let mut m = marks.to_vec();
            for hm in &html_marks {
                if !m.contains(hm) {
                    m.push(hm.clone());
                }
            }
            m.sort_by_key(Mark::rank);
            merged = m;
            &merged
        };

        let data = child.data.borrow();
        match &data.value {
            NodeValue::Text(t) => buf.push_text(t, effective),
            NodeValue::SoftBreak => {
                let s = if buf.ctx == InlineCtx::Normal { "\n" } else { " " };
                buf.push_text(s, effective);
            }
            NodeValue::LineBreak => buf.push_node(PmNode::new("hardBreak"), effective),
            NodeValue::Code(code) => buf.push_text(&code.literal, &with_mark(effective, Mark::Code)),
            NodeValue::Emph(_) => collect_children(child, &with_mark(effective, Mark::Italic), buf),
            NodeValue::Strong(_) => collect_children(child, &with_mark(effective, Mark::Bold), buf),
            NodeValue::Strikethrough(_) => {
                collect_children(child, &with_mark(effective, Mark::Strike), buf)
            }
            NodeValue::Underline => {
                collect_children(child, &with_mark(effective, Mark::Underline), buf)
            }
            NodeValue::Link(link) => {
                let mark = Mark::Link {
                    href: link.url.clone(),
                    title: (!link.title.is_empty()).then(|| link.title.clone()),
                };
                collect_children(child, &with_mark(effective, mark), buf);
            }
            NodeValue::Image(link) => {
                let title = (!link.title.is_empty()).then(|| link.title.clone());
                let node = PmNode::new("image").with_attrs(Attrs::Image {
                    src: link.url.clone(),
                    raw_src: link.url.clone(),
                    alt: child.collect_text(),
                    title,
                });
                buf.push_node(node, effective);
            }
            NodeValue::Math(math) => {
                if math.display_math {
                    buf.push_node(raw_inline(format!("$${}$$", math.literal)), effective);
                } else {
                    let node = PmNode::new("inlineMath").with_attrs(Attrs::Math {
                        latex: math.literal.clone(),
                    });
                    buf.push_node(node, effective);
                }
            }
            NodeValue::HtmlInline(html) => {
                if is_br_tag(html) {
                    buf.push_node(PmNode::new("hardBreak"), effective);
                } else if let Some((closing, mark)) = html_tag_mark(html) {
                    if closing {
                        if let Some(pos) = html_marks.iter().rposition(|m| *m == mark) {
                            html_marks.remove(pos);
                        }
                    } else {
                        html_marks.push(mark);
                    }
                } else {
                    buf.push_node(raw_inline(html.clone()), effective);
                }
            }
            NodeValue::FootnoteReference(fr) => {
                buf.push_node(raw_inline(format!("[^{}]", fr.name)), effective);
            }
            NodeValue::Raw(raw) => buf.push_node(raw_inline(raw.clone()), effective),
            _ => {
                if child.first_child().is_some() {
                    collect_children(child, effective, buf);
                } else {
                    buf.push_text(&child.collect_text(), effective);
                }
            }
        }
    }
}
