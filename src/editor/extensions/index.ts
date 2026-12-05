import { InputRule, Mark, mergeAttributes, type AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TyporaCodeBlock } from './CodeBlockView';
import { GithubAlert } from './GithubAlertExtension';
import { createLocalImageExtension } from './LocalImageExtension';
import { InlineMath, MathBlock } from './MathExtension';
import { RawBlock, RawInline } from './RawExtension';
import { SearchExtension } from './SearchExtension';
import { TyporaInputRules } from './TyporaInputRules';

/** Inline code that can be combined with bold/italic/link (GitHub allows `**`code`**`). */
const InlineCodeMark = Mark.create({
  name: 'code',
  excludes: '',
  code: true,
  exitable: true,

  parseHTML() {
    return [{ tag: 'code' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['code', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-Backquote': () => this.editor.commands.toggleMark(this.name),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(^|[^`])`([^`\n]+)`$/,
        handler: ({ range, match, chain }) => {
          const prefix = match[1] ?? '';
          const codeText = match[2];
          if (!codeText) return;
          chain()
            .deleteRange({ from: range.from + prefix.length, to: range.to })
            .insertContent({ type: 'text', text: codeText, marks: [{ type: this.name }] })
            .unsetMark(this.name)
            .run();
        },
      }),
    ];
  },
});

const textAlignAttribute = {
  textAlign: {
    default: null,
    parseHTML: (element: HTMLElement) => element.style.textAlign || null,
    renderHTML: (attributes: Record<string, unknown>) =>
      attributes.textAlign ? { style: `text-align: ${String(attributes.textAlign)}` } : {},
  },
};

const AlignedTableCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...textAlignAttribute };
  },
});

const AlignedTableHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...textAlignAttribute };
  },
});

export interface EditorExtensionOptions {
  getBaseDir: () => string | null;
}

/** The full TipTap schema/behaviour. Shared by the editor and schema tests. */
export function createEditorExtensions({ getBaseDir }: EditorExtensionOptions): AnyExtension[] {
  return [
    StarterKit.configure({
      codeBlock: false,
      code: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
      },
    }),
    InlineCodeMark,
    TyporaCodeBlock,
    Table.configure({ resizable: false }),
    TableRow,
    AlignedTableHeader,
    AlignedTableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    createLocalImageExtension(getBaseDir),
    MathBlock,
    InlineMath,
    GithubAlert,
    RawBlock,
    RawInline,
    TyporaInputRules,
    SearchExtension,
  ];
}
