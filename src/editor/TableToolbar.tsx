import React, { useLayoutEffect, useRef } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns3,
  Rows3,
  Trash2,
} from 'lucide-react';

interface TableToolbarProps {
  editor: Editor;
}

function setColumnAlignment(editor: Editor, align: 'left' | 'center' | 'right'): void {
  const { state, view } = editor;
  const { $from } = state.selection;

  let tablePos = -1;
  let tableNode = null;
  let targetCol = -1;

  for (let d = $from.depth; d > 0; d -= 1) {
    const node = $from.node(d);
    if (node.type.name === 'tableRow' && targetCol === -1) {
      targetCol = $from.index(d);
    }
    if (node.type.name === 'table') {
      tableNode = node;
      tablePos = $from.before(d);
      break;
    }
  }

  if (!tableNode || tablePos < 0 || targetCol < 0) return;

  const tr = state.tr;
  let rowOffset = tablePos + 1;

  for (let r = 0; r < tableNode.childCount; r += 1) {
    const row = tableNode.child(r);
    let cellOffset = rowOffset + 1;
    for (let c = 0; c < row.childCount; c += 1) {
      const cell = row.child(c);
      if (c === targetCol) {
        tr.setNodeMarkup(cellOffset, undefined, {
          ...cell.attrs,
          textAlign: align,
        });
      }
      cellOffset += cell.nodeSize;
    }
    rowOffset += row.nodeSize;
  }

  view.dispatch(tr);
}

function findActiveTablePos(editor: Editor): number {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type.name === 'table') {
      return $from.before(d);
    }
  }
  return -1;
}

function findActiveTableElement(editor: Editor, tablePos: number): HTMLTableElement | null {
  if (tablePos < 0) return null;
  const dom = editor.view.nodeDOM(tablePos);
  if (dom instanceof HTMLTableElement) return dom;
  if (dom instanceof HTMLElement) {
    const inner = dom.querySelector('table');
    if (inner instanceof HTMLTableElement) return inner;
  }
  const atSel = editor.view.domAtPos(editor.state.selection.from).node;
  const el = atSel instanceof HTMLElement ? atSel : atSel.parentElement;
  return el?.closest('table') ?? null;
}

export const TableToolbar: React.FC<TableToolbarProps> = ({ editor }) => {
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  // Subscribe only to the active table position so typing inside the table does not re-render.
  const tablePos = useEditorState({
    editor,
    selector: ({ editor: ed }) => findActiveTablePos(ed),
  });

  useLayoutEffect(() => {
    if (tablePos < 0) return;
    let rafId = 0;

    const updatePosition = () => {
      rafId = 0;
      const toolbarEl = toolbarRef.current;
      if (!toolbarEl) return;
      const wrapperEl = toolbarEl.offsetParent as HTMLElement | null;
      const tableEl = findActiveTableElement(editor, tablePos);
      if (!wrapperEl || !tableEl) return;

      const scrollEl = document.getElementById('editor-scroll-container');
      const wrapperRect = wrapperEl.getBoundingClientRect();
      const tableRect = tableEl.getBoundingClientRect();
      const toolbarHeight = toolbarEl.offsetHeight || 34;

      const rawTop = tableRect.top - wrapperRect.top - toolbarHeight - 6;
      const visibleTop = scrollEl
        ? scrollEl.getBoundingClientRect().top - wrapperRect.top + 8
        : rawTop;
      const maxTop = tableRect.bottom - wrapperRect.top - toolbarHeight - 4;
      const top = Math.max(6, Math.min(Math.max(rawTop, visibleTop), Math.max(rawTop, maxTop)));
      toolbarEl.style.top = `${Math.round(top)}px`;
    };

    const scheduleUpdate = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updatePosition);
    };

    updatePosition();
    const scrollEl = document.getElementById('editor-scroll-container');
    scrollEl?.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    editor.on('transaction', scheduleUpdate);

    return () => {
      scrollEl?.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      editor.off('transaction', scheduleUpdate);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [editor, tablePos]);

  if (tablePos < 0) return null;

  return (
    <div
      ref={toolbarRef}
      className="table-floating-toolbar"
      role="toolbar"
      aria-label="表格工具栏"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="table-tb-btn"
        onClick={() => editor.chain().focus().addRowBefore().run()}
        title="在上方插入行"
      >
        <Rows3 size={13} />
        <span>+上行</span>
      </button>
      <button
        type="button"
        className="table-tb-btn"
        onClick={() => editor.chain().focus().addRowAfter().run()}
        title="在下方插入行"
      >
        <Rows3 size={13} />
        <span>+下行</span>
      </button>
      <button
        type="button"
        className="table-tb-btn danger"
        onClick={() => editor.chain().focus().deleteRow().run()}
        title="删除当前行"
      >
        <span>删行</span>
      </button>

      <div className="table-tb-sep" />

      <button
        type="button"
        className="table-tb-btn"
        onClick={() => editor.chain().focus().addColumnBefore().run()}
        title="在左侧插入列"
      >
        <Columns3 size={13} />
        <span>+左列</span>
      </button>
      <button
        type="button"
        className="table-tb-btn"
        onClick={() => editor.chain().focus().addColumnAfter().run()}
        title="在右侧插入列"
      >
        <Columns3 size={13} />
        <span>+右列</span>
      </button>
      <button
        type="button"
        className="table-tb-btn danger"
        onClick={() => editor.chain().focus().deleteColumn().run()}
        title="删除当前列"
      >
        <span>删列</span>
      </button>

      <div className="table-tb-sep" />

      <button
        type="button"
        className="table-tb-btn"
        onClick={() => setColumnAlignment(editor, 'left')}
        title="左对齐"
      >
        <AlignLeft size={13} />
      </button>
      <button
        type="button"
        className="table-tb-btn"
        onClick={() => setColumnAlignment(editor, 'center')}
        title="居中对齐"
      >
        <AlignCenter size={13} />
      </button>
      <button
        type="button"
        className="table-tb-btn"
        onClick={() => setColumnAlignment(editor, 'right')}
        title="右对齐"
      >
        <AlignRight size={13} />
      </button>

      <div className="table-tb-sep" />

      <button
        type="button"
        className="table-tb-btn danger"
        onClick={() => editor.chain().focus().deleteTable().run()}
        title="删除整个表格"
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
};
