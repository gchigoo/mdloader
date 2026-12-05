use super::*;
use serde_json::{json, Value};

/// Simulate "open then save without edits": every block that has a source ref is sent as a ref.
fn save_untouched(md: &str) -> String {
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let doc = serde_json::to_value(&parsed.doc).unwrap();
    let mut blocks: Vec<BlockInput> = Vec::new();
    let mut last_ref: Option<u32> = None;
    for (node, r) in doc["content"].as_array().unwrap().iter().zip(parsed.block_refs.iter()) {
        match r {
            // Consecutive blocks sharing a ref collapse into one, like the frontend does.
            Some(seq) if last_ref == Some(*seq) => {}
            Some(seq) => blocks.push(BlockInput::Ref { seq: *seq }),
            None => blocks.push(BlockInput::Node { node: node.clone() }),
        }
        last_ref = *r;
    }
    let stored = store.get(parsed.doc_id).unwrap();
    serialize_blocks(Some(&stored), &blocks).unwrap()
}

/// Simulate "every block was edited": all blocks go through the comrak formatter.
fn save_all_formatted(md: &str) -> String {
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let doc = serde_json::to_value(&parsed.doc).unwrap();
    let blocks: Vec<BlockInput> = doc["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| BlockInput::Node { node: node.clone() })
        .collect();
    serialize_blocks(None, &blocks).unwrap()
}

fn doc_of(md: &str) -> Value {
    let store = DocStore::new();
    serde_json::to_value(parse_markdown(&store, md).doc).unwrap()
}

const PROBES: &[(&str, &str)] = &[
    ("front matter", "---\ntitle: Hello\ntags: [a, b]\n---\n\n# Body\n"),
    ("footnote", "Text with note[^1].\n\n[^1]: The footnote.\n"),
    ("reference link", "See [docs][ref].\n\n[ref]: https://example.com\n"),
    ("escapes", "Literal \\*not italic\\* and 1\\. not a list\n"),
    ("literal hash", "\\# not a heading\n"),
    ("badge link", "[![CI](https://img.shields.io/badge/ci-ok-green)](https://github.com)\n"),
    ("loose list", "- item one\n\n  second paragraph of item one\n\n- item two\n"),
    ("html block", "<div align=\"center\">\n  <img src=\"logo.png\">\n</div>\n"),
    ("nested emphasis", "**bold *both* bold**\n"),
    ("setext + star bullets", "Title\n=====\n\n* a\n* b\n"),
    ("tight blocks", "# H\nparagraph right after\n- list right after\n"),
    ("no trailing newline", "# Title\n\nLast line"),
    ("leading blank lines", "\n\n# Title\n"),
    ("alert", "> [!NOTE]\n> Note body\n"),
    ("math", "Inline $E=mc^2$ here.\n\n$$\n\\int_0^1 x\\,dx\n$$\n"),
    ("table", "| a | b |\n|:--|--:|\n| 1 | 2 |\n"),
    ("tasks", "- [x] done\n- [ ] todo\n"),
    ("mixed list", "- [ ] task\n- plain\n"),
    ("cjk", "# 标题\n\n中文段落，**加粗**文字。\n"),
];

#[test]
fn untouched_documents_round_trip_byte_for_byte() {
    for (name, md) in PROBES {
        assert_eq!(&save_untouched(md), md, "case `{name}` changed on save");
    }
}

#[test]
fn formatted_output_preserves_meaning() {
    // Re-generating every block must not change the parsed document.
    for (name, md) in PROBES {
        let once = save_all_formatted(md);
        assert_eq!(doc_of(&once), doc_of(md), "case `{name}` changed meaning:\n{once}");
    }
}

#[test]
fn front_matter_and_footnotes_survive_parsing() {
    let doc = doc_of("---\ntitle: x\n---\n\nText[^1].\n\n[^1]: Note.\n");
    let content = doc["content"].as_array().unwrap();
    assert_eq!(content[0]["type"], "rawBlock");
    assert_eq!(content[0]["attrs"]["kind"], "frontMatter");
    assert_eq!(content[0]["attrs"]["src"], "---\ntitle: x\n---");
    assert_eq!(content[1]["content"][1]["type"], "rawInline");
    assert_eq!(content[1]["content"][1]["attrs"]["src"], "[^1]");
    assert_eq!(content[2]["attrs"]["kind"], "footnote");
    assert_eq!(content[2]["attrs"]["src"], "[^1]: Note.");
}

#[test]
fn reference_definitions_become_raw_blocks() {
    let doc = doc_of("See [docs][ref].\n\n[ref]: https://example.com\n");
    let content = doc["content"].as_array().unwrap();
    assert_eq!(content[1]["type"], "rawBlock");
    assert_eq!(content[1]["attrs"]["kind"], "definitions");
}

#[test]
fn definition_without_blank_line_survives_editing_paragraph() {
    let md = "[ref]: https://example.com\nSee [docs][ref].\n";
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let stored = store.get(parsed.doc_id).unwrap();
    let blocks = vec![
        BlockInput::Ref { seq: parsed.block_refs[0].unwrap() },
        BlockInput::Node {
            node: para(json!([{ "type": "text", "text": "Updated paragraph." }])),
        },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    assert!(out.contains("[ref]: https://example.com"), "{out}");
    assert!(out.contains("Updated paragraph."), "{out}");
}

#[test]
fn multiline_definition_is_classified_as_definitions() {
    let md = "[ref]:\n  https://example.com\n  \"Docs\"\nSee [docs][ref].\n";
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let doc = serde_json::to_value(&parsed.doc).unwrap();
    let content = doc["content"].as_array().unwrap();
    assert_eq!(content[0]["type"], "rawBlock");
    assert_eq!(content[0]["attrs"]["kind"], "definitions");

    let stored = store.get(parsed.doc_id).unwrap();
    let blocks = vec![
        BlockInput::Ref { seq: parsed.block_refs[0].unwrap() },
        BlockInput::Node {
            node: para(json!([{ "type": "text", "text": "Changed" }])),
        },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    assert!(out.contains("https://example.com"), "{out}");
    assert!(out.contains("Changed"), "{out}");
}

#[test]
fn definition_inside_blockquote_and_list_survives_formatting() {
    let quote_md = "> [ref]: https://example.com\n> See [docs][ref].\n";
    assert_eq!(save_untouched(quote_md), quote_md);
    let quote_fmt = save_all_formatted(quote_md);
    assert!(quote_fmt.contains("[ref]: https://example.com"), "{quote_fmt}");
    assert_eq!(doc_of(&quote_fmt), doc_of(quote_md), "{quote_fmt}");

    let list_md = "- [ref]: https://example.com\n  See [docs][ref].\n";
    assert_eq!(save_untouched(list_md), list_md);
    let list_fmt = save_all_formatted(list_md);
    assert!(list_fmt.contains("[ref]: https://example.com"), "{list_fmt}");
    assert_eq!(doc_of(&list_fmt), doc_of(list_md), "{list_fmt}");
}

#[test]
fn mixed_list_blocks_share_one_source_ref() {
    let store = DocStore::new();
    let parsed = parse_markdown(&store, "- [ ] task\n- plain\n");
    assert_eq!(parsed.block_refs, vec![Some(0), Some(0)]);
}

fn para(content: Value) -> Value {
    json!({ "type": "paragraph", "content": content })
}

fn format_one(node: Value) -> String {
    serialize_blocks(None, &[BlockInput::Node { node }]).unwrap()
}

#[test]
fn edited_text_is_escaped() {
    let out = format_one(para(json!([{ "type": "text", "text": "*not italic* and # hash" }])));
    let reparsed = doc_of(&out);
    assert_eq!(reparsed["content"][0]["content"][0]["text"], "*not italic* and # hash");
    assert!(out.contains("\\*not italic\\*"), "{out}");
}

#[test]
fn nested_marks_nest_instead_of_splitting() {
    let out = format_one(para(json!([
        { "type": "text", "text": "bold ", "marks": [{ "type": "bold" }] },
        { "type": "text", "text": "both", "marks": [{ "type": "bold" }, { "type": "italic" }] },
        { "type": "text", "text": " bold", "marks": [{ "type": "bold" }] },
    ])));
    assert_eq!(out, "**bold *both* bold**\n");
}

#[test]
fn emphasis_whitespace_is_hoisted_outside_delimiters() {
    let out = format_one(para(json!([
        { "type": "text", "text": "a " },
        { "type": "text", "text": " word ", "marks": [{ "type": "bold" }] },
        { "type": "text", "text": "b" },
    ])));
    assert_eq!(out, "a  **word** b\n");
}

#[test]
fn underline_bold_code_and_links_combine() {
    let out = format_one(para(json!([
        { "type": "text", "text": "u", "marks": [{ "type": "underline" }] },
        { "type": "text", "text": " " },
        { "type": "text", "text": "x", "marks": [{ "type": "bold" }, { "type": "code" }] },
        { "type": "text", "text": " " },
        { "type": "text", "text": "y", "marks": [
            { "type": "link", "attrs": { "href": "https://e.com", "target": "_blank", "rel": null } },
            { "type": "code" }
        ] },
    ])));
    assert_eq!(out, "<u>u</u> **`x`** [`y`](https://e.com)\n");
}

#[test]
fn loose_list_items_keep_blank_lines() {
    let list = json!({ "type": "bulletList", "content": [
        { "type": "listItem", "content": [
            para(json!([{ "type": "text", "text": "one" }])),
            para(json!([{ "type": "text", "text": "more" }])),
        ]},
        { "type": "listItem", "content": [para(json!([{ "type": "text", "text": "two" }]))] },
    ]});
    let out = format_one(list);
    // comrak indents the separating blank line; what matters is that the item stays loose.
    let doc = doc_of(&out);
    let items = doc["content"][0]["content"].as_array().unwrap();
    assert_eq!(items.len(), 2, "{out}");
    assert_eq!(items[0]["content"].as_array().unwrap().len(), 2, "{out}");
    assert_eq!(items[0]["content"][1]["content"][0]["text"], "more");
}

#[test]
fn tasks_tables_alerts_and_math_format_as_gfm() {
    let tasks = json!({ "type": "taskList", "content": [
        { "type": "taskItem", "attrs": { "checked": true }, "content": [para(json!([{ "type": "text", "text": "done" }]))] },
        { "type": "taskItem", "attrs": { "checked": false }, "content": [para(json!([{ "type": "text", "text": "todo" }]))] },
    ]});
    assert_eq!(format_one(tasks), "- [x] done\n- [ ] todo\n");

    let table = json!({ "type": "table", "content": [
        { "type": "tableRow", "content": [
            { "type": "tableHeader", "attrs": { "textAlign": "left", "colwidth": null }, "content": [para(json!([{ "type": "text", "text": "a|b" }]))] },
            { "type": "tableHeader", "attrs": { "textAlign": "right" }, "content": [para(json!([{ "type": "text", "text": "c" }]))] },
        ]},
        { "type": "tableRow", "content": [
            { "type": "tableCell", "content": [para(json!([{ "type": "text", "text": "1" }]))] },
        ]},
    ]});
    let out = format_one(table);
    assert_eq!(out, "| a\\|b | c |\n| :-- | --: |\n| 1 |  |\n");

    let alert = json!({ "type": "githubAlert", "attrs": { "alertType": "WARNING", "title": null },
        "content": [para(json!([{ "type": "text", "text": "careful" }]))] });
    assert_eq!(format_one(alert), "> [!WARNING]\n> careful\n");

    let math = json!({ "type": "mathBlock", "attrs": { "latex": "x^2" } });
    assert_eq!(format_one(math), "$$\nx^2\n$$\n");

    let inline_math = para(json!([
        { "type": "text", "text": "a " },
        { "type": "inlineMath", "attrs": { "latex": "x+1" } },
    ]));
    assert_eq!(format_one(inline_math), "a $x+1$\n");
}

#[test]
fn code_fence_grows_when_content_contains_backticks() {
    let code = json!({ "type": "codeBlock", "attrs": { "language": "md" },
        "content": [{ "type": "text", "text": "```\ninner\n```" }] });
    assert_eq!(format_one(code), "````md\n```\ninner\n```\n````\n");
}

#[test]
fn inserting_a_block_between_tight_blocks_adds_separation() {
    let md = "para\n- item\n";
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let refs = &parsed.block_refs;
    let stored = store.get(parsed.doc_id).unwrap();
    let blocks = vec![
        BlockInput::Ref { seq: refs[0].unwrap() },
        BlockInput::Node { node: para(json!([{ "type": "text", "text": "new" }])) },
        BlockInput::Ref { seq: refs[1].unwrap() },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    assert_eq!(out, "para\n\nnew\n\n- item\n");
}

#[test]
fn edited_block_keeps_neighbours_verbatim() {
    let md = "* star list\n* kept\n\nSetext\n======\n\nold paragraph\n";
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let refs = &parsed.block_refs;
    let stored = store.get(parsed.doc_id).unwrap();
    let blocks = vec![
        BlockInput::Ref { seq: refs[0].unwrap() },
        BlockInput::Ref { seq: refs[1].unwrap() },
        BlockInput::Node { node: para(json!([{ "type": "text", "text": "new paragraph" }])) },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    assert_eq!(out, "* star list\n* kept\n\nSetext\n======\n\nnew paragraph\n");
}

#[test]
fn adjacent_lists_do_not_merge() {
    let md = "- a\n\npara\n\n- b\n";
    let store = DocStore::new();
    let parsed = parse_markdown(&store, md);
    let refs = &parsed.block_refs;
    let stored = store.get(parsed.doc_id).unwrap();
    // The paragraph between the two lists was deleted.
    let blocks = vec![
        BlockInput::Ref { seq: refs[0].unwrap() },
        BlockInput::Ref { seq: refs[2].unwrap() },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    let doc = doc_of(&out);
    assert_eq!(doc["content"].as_array().unwrap().len(), 3, "{out}");

    // A new list right after an existing list uses the other bullet marker.
    let new_list = json!({ "type": "bulletList", "content": [
        { "type": "listItem", "content": [para(json!([{ "type": "text", "text": "c" }]))] }
    ]});
    let blocks = vec![
        BlockInput::Ref { seq: refs[0].unwrap() },
        BlockInput::Node { node: new_list },
    ];
    let out = serialize_blocks(Some(&stored), &blocks).unwrap();
    assert_eq!(out, "- a\n\n* c\n");
}

#[test]
fn stale_document_reference_is_reported() {
    let err = serialize_blocks(None, &[BlockInput::Ref { seq: 0 }]).unwrap_err();
    assert_eq!(err, STALE_DOC_ERROR);
}

#[test]
fn crlf_input_is_normalised() {
    let doc = doc_of("# Title\r\n\r\nLine\r\n");
    assert_eq!(doc["content"][1]["content"][0]["text"], "Line");
}

#[test]
fn list_items_always_start_with_paragraph() {
    let doc = doc_of("- ```\n  code\n  ```\n");
    let item = &doc["content"][0]["content"][0];
    assert_eq!(item["content"][0]["type"], "paragraph");
    assert_eq!(item["content"][1]["type"], "codeBlock");
    // ...and the placeholder paragraph is dropped again when formatting.
    let out = save_all_formatted("- ```\n  code\n  ```\n");
    assert_eq!(out, "- ```\n  code\n  ```\n");
}

const FIXTURE_MD: &str = include_str!("../../../src/markdown/__tests__/fixtures/all-nodes.md");
const FIXTURE_TIPTAP: &str =
    include_str!("../../../src/markdown/__tests__/fixtures/all-nodes.tiptap.json");

#[test]
fn fixture_document_round_trips_untouched() {
    assert_eq!(save_untouched(FIXTURE_MD), FIXTURE_MD);
}

/// Cross-language contract: the JSON exactly as TipTap normalises it (generated by the frontend
/// test suite) must format back to Markdown with the same meaning as the source.
#[test]
fn tiptap_normalised_json_formats_back_to_equivalent_markdown() {
    let tiptap: Value = serde_json::from_str(FIXTURE_TIPTAP).unwrap();
    let blocks: Vec<BlockInput> = tiptap["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| BlockInput::Node { node: node.clone() })
        .collect();
    let out = serialize_blocks(None, &blocks).unwrap();
    assert_eq!(doc_of(&out), doc_of(FIXTURE_MD), "formatted:\n{out}");
}
