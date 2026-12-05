//! Write the Rust parser output for a Markdown file as JSON (used by the frontend schema tests).
//! Run: cargo run --example gen_fixture -- <input.md> <output.json>

use mdloader_lib::markdown::{parse_markdown, DocStore};

fn main() {
    let mut args = std::env::args().skip(1);
    let input = args.next().expect("input .md path");
    let output = args.next().expect("output .json path");
    let text = std::fs::read_to_string(&input).expect("read input");
    let store = DocStore::new();
    let parsed = parse_markdown(&store, &text);
    let json = serde_json::to_string_pretty(&parsed).expect("serialize");
    std::fs::write(&output, json).expect("write output");
    println!("wrote {output}");
}
