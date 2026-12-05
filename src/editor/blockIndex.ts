import type { JSONContent } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { BlockInput, ParsedDoc, SaveContent } from '../types';

/**
 * Maps top-level editor blocks back to the source blocks they were parsed from.
 *
 * ProseMirror nodes are immutable and structurally shared, so a top-level node that the user
 * never touched keeps its object identity across edits: a WeakMap lookup tells us — for free —
 * which blocks can be written back byte-for-byte by Rust.
 */
export interface BlockIndex {
  docId: number;
  byNode: WeakMap<PmNode, number>;
  /** Fallback for blocks restored by undo / moved (new objects, same content). */
  byContent: Map<string, Array<{ node: PmNode; ref: number }>>;
  /** Number of editor blocks produced by each source block. */
  groupSize: Map<number, number>;
}

function jsonText(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? []).map(jsonText).join('');
}

function contentKey(node: PmNode): string {
  return `${node.type.name}\u0000${node.textContent}`;
}

export function buildBlockIndex(doc: PmNode, parsed: ParsedDoc): BlockIndex | null {
  const source = parsed.doc.content ?? [];
  // TipTap may append a trailing paragraph; anything else means the structure changed on load.
  if (doc.childCount !== source.length && doc.childCount !== source.length + 1) {
    return null;
  }

  const groupSize = new Map<number, number>();
  for (const ref of parsed.blockRefs) {
    if (ref != null) groupSize.set(ref, (groupSize.get(ref) ?? 0) + 1);
  }

  const byNode = new WeakMap<PmNode, number>();
  const byContent = new Map<string, Array<{ node: PmNode; ref: number }>>();
  doc.forEach((child, _offset, i) => {
    const ref = parsed.blockRefs[i];
    const json = source[i];
    if (ref == null || !json) return;
    // Only trust the mapping when TipTap kept the block exactly as parsed.
    if (json.type !== child.type.name || jsonText(json) !== child.textContent) return;
    byNode.set(child, ref);
    const key = contentKey(child);
    const list = byContent.get(key);
    if (list) list.push({ node: child, ref });
    else byContent.set(key, [{ node: child, ref }]);
  });

  return { docId: parsed.docId, byNode, byContent, groupSize };
}

function lookupRef(index: BlockIndex, node: PmNode): number | undefined {
  const direct = index.byNode.get(node);
  if (direct !== undefined) return direct;
  const candidates = index.byContent.get(contentKey(node));
  return candidates?.find((c) => c.node.eq(node))?.ref;
}

/** Build the save payload: untouched source groups as `{ref}`, everything else as node JSON. */
export function buildSaveContent(doc: PmNode, index: BlockIndex | null): SaveContent {
  const blocks: BlockInput[] = [];
  if (!index) {
    doc.forEach((child) => blocks.push({ node: child.toJSON() as JSONContent }));
    return { docId: null, blocks };
  }

  let run: { ref: number; nodes: PmNode[] } | null = null;
  const flush = () => {
    if (!run) return;
    if (run.nodes.length === index.groupSize.get(run.ref)) {
      blocks.push({ ref: run.ref });
    } else {
      // Part of a multi-block group changed: re-generate the blocks that remain.
      for (const n of run.nodes) blocks.push({ node: n.toJSON() as JSONContent });
    }
    run = null;
  };

  doc.forEach((child) => {
    const ref = lookupRef(index, child);
    if (ref === undefined) {
      flush();
      blocks.push({ node: child.toJSON() as JSONContent });
      return;
    }
    const size = index.groupSize.get(ref) ?? 1;
    if (run && run.ref === ref && run.nodes.length < size) {
      run.nodes.push(child);
    } else {
      flush();
      run = { ref, nodes: [child] };
    }
  });
  flush();

  return { docId: index.docId, blocks };
}

/** Same payload with every block re-generated (used when Rust no longer has the source). */
export function buildFullSaveContent(doc: PmNode): SaveContent {
  return buildSaveContent(doc, null);
}
