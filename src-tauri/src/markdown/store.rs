use super::BlockKind;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// Original source text of a parsed document plus the byte range of every top-level block.
#[derive(Debug)]
pub struct StoredDoc {
    pub text: String,
    /// `ranges[seq] = (start, end)`; each range runs to the start of the next block, so
    /// concatenating consecutive ranges reproduces the original text exactly.
    pub ranges: Vec<(usize, usize)>,
    pub kinds: Vec<BlockKind>,
}

const CAPACITY: usize = 16;

/// Small LRU of recently parsed documents, keyed by document id.
#[derive(Debug, Default)]
pub struct DocStore {
    inner: Mutex<StoreInner>,
}

#[derive(Debug, Default)]
struct StoreInner {
    next_id: u64,
    docs: VecDeque<(u64, Arc<StoredDoc>)>,
}

impl DocStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&self, doc: StoredDoc) -> u64 {
        let mut inner = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        inner.next_id += 1;
        let id = inner.next_id;
        inner.docs.push_back((id, Arc::new(doc)));
        while inner.docs.len() > CAPACITY {
            inner.docs.pop_front();
        }
        id
    }

    pub fn get(&self, id: u64) -> Option<Arc<StoredDoc>> {
        let mut inner = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let pos = inner.docs.iter().position(|(doc_id, _)| *doc_id == id)?;
        let entry = inner.docs.remove(pos)?;
        let doc = entry.1.clone();
        inner.docs.push_back(entry);
        Some(doc)
    }

    pub fn release(&self, id: u64) {
        let mut inner = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        inner.docs.retain(|(doc_id, _)| *doc_id != id);
    }
}
