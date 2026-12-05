import { Extension, InputRule } from '@tiptap/core';

export const TyporaInputRules = Extension.create({
  name: 'typoraInputRules',

  addInputRules() {
    return [
      // ![alt](src) -> inline image
      new InputRule({
        find: /!\[([^\]\n]*)\]\(([^)\s]+)\)$/,
        handler: ({ range, match, chain }) => {
          const alt = match[1] ?? '';
          const src = match[2] ?? '';
          if (!src) return;
          chain()
            .deleteRange(range)
            .insertContent({
              type: 'image',
              attrs: { src, rawSrc: src, alt },
            })
            .run();
        },
      }),

      // [text](url) -> link mark (avoid matching images starting with !)
      new InputRule({
        find: /(^|[^!])\[([^\]\n]+)\]\(([^)\s]+)\)$/,
        handler: ({ range, match, chain }) => {
          const prefix = match[1] ?? '';
          const text = match[2] ?? '';
          const href = match[3] ?? '';
          if (!text || !href) return;
          chain()
            .deleteRange(range)
            .insertContent([
              ...(prefix ? [{ type: 'text', text: prefix }] : []),
              {
                type: 'text',
                text,
                marks: [{ type: 'link', attrs: { href } }],
              },
            ])
            .run();
        },
      }),

      // | col1 | col2 | + space -> create GFM table with header row + 1 body row
      new InputRule({
        find: /^\|(.+)\|\s$/,
        handler: ({ range, match, chain }) => {
          const rawRow = match[1] ?? '';
          const headers = rawRow
            .split('|')
            .map((cell) => cell.trim());
          if (headers.length === 0) return;

          chain()
            .deleteRange(range)
            .insertContent({
              type: 'table',
              content: [
                {
                  type: 'tableRow',
                  content: headers.map((h) => ({
                    type: 'tableHeader',
                    content: [
                      h
                        ? { type: 'paragraph', content: [{ type: 'text', text: h }] }
                        : { type: 'paragraph' },
                    ],
                  })),
                },
                {
                  type: 'tableRow',
                  content: headers.map(() => ({
                    type: 'tableCell',
                    content: [{ type: 'paragraph' }],
                  })),
                },
              ],
            })
            .run();
        },
      }),
    ];
  },
});
