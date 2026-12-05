//! Benchmark the Rust Markdown engine on documents of increasing size.
//! Run: cargo run --release --example md_bench

use mdloader_lib::markdown::{parse_markdown, serialize_blocks, BlockInput, DocStore};
use std::time::Instant;

const SAMPLE: &str = include_str!("../../src/markdown/welcomeDoc.md");

fn bench<T>(runs: usize, mut f: impl FnMut() -> T) -> f64 {
    f();
    let start = Instant::now();
    for _ in 0..runs {
        std::hint::black_box(f());
    }
    start.elapsed().as_secs_f64() * 1000.0 / runs as f64
}

fn main() {
    for reps in [10usize, 100, 500] {
        let md = vec![SAMPLE; reps].join("\n");
        let lines = md.lines().count();
        let store = DocStore::new();

        let t_comrak = bench(5, || {
            let arena = comrak::Arena::new();
            let root = comrak::parse_document(&arena, &md, &mdloader_lib::markdown::comrak_options());
            root.children().count()
        });
        let t_parse = bench(5, || parse_markdown(&store, &md));
        let parsed = parse_markdown(&store, &md);
        let t_json = bench(5, || serde_json::to_string(&parsed.doc).unwrap());
        let json_kb = serde_json::to_string(&parsed.doc).unwrap().len() / 1024;

        let stored = store.get(parsed.doc_id).unwrap();
        let refs: Vec<BlockInput> = {
            let mut out = Vec::new();
            let mut last = None;
            for r in &parsed.block_refs {
                if let Some(seq) = r {
                    if last != Some(*seq) {
                        out.push(BlockInput::Ref { seq: *seq });
                    }
                }
                last = *r;
            }
            out
        };
        let t_save_untouched = bench(5, || serialize_blocks(Some(&stored), &refs).unwrap());

        let nodes: Vec<BlockInput> = serde_json::to_value(&parsed.doc).unwrap()["content"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| BlockInput::Node { node: n.clone() })
            .collect();
        let t_save_all_edited = bench(3, || serialize_blocks(None, &nodes).unwrap());

        println!(
            "{lines:>6} lines / {:>5} KB md / {json_kb:>5} KB json | comrak only {t_comrak:>6.1}ms | parse total {t_parse:>7.1}ms | to JSON string {t_json:>6.1}ms | save untouched {t_save_untouched:>5.2}ms | save all-edited {t_save_all_edited:>6.1}ms",
            md.len() / 1024
        );
    }
}
