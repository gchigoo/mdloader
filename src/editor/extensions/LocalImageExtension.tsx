import React, { useEffect, useState } from 'react';
import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { tauriApi } from '../../api/tauri';

export function createLocalImageExtension(getBaseDir: () => string | null) {
  const LocalImageNodeView: React.FC<NodeViewProps> = ({ node, updateAttributes, selected }) => {
    const rawSrc = String(node.attrs.rawSrc || node.attrs.src || '');
    const alt = String(node.attrs.alt ?? '');
    const [displaySrc, setDisplaySrc] = useState<string>(rawSrc);
    const [showEdit, setShowEdit] = useState(false);

    useEffect(() => {
      let active = true;
      const baseDir = getBaseDir();
      tauriApi
        .resolveImageDisplaySrc(baseDir, rawSrc)
        .then((resolved) => {
          if (active) setDisplaySrc(resolved || rawSrc);
        })
        .catch(() => {
          if (active) setDisplaySrc(rawSrc);
        });
      return () => {
        active = false;
      };
    }, [rawSrc]);

    return (
      <NodeViewWrapper as="span" className={`local-image-wrapper ${selected ? 'selected' : ''}`}>
        <img
          src={displaySrc}
          alt={alt}
          title={node.attrs.title ? String(node.attrs.title) : undefined}
          onClick={() => setShowEdit((v) => !v)}
          style={{ cursor: 'pointer' }}
        />
        {(showEdit || selected) && (
          <div className="local-image-popover" contentEditable={false}>
            <input
              type="text"
              value={alt}
              placeholder="图片描述 (alt)"
              onChange={(e) => updateAttributes({ alt: e.target.value })}
            />
            <input
              type="text"
              value={rawSrc}
              placeholder="图片路径或 URL"
              style={{ width: 220 }}
              onChange={(e) => updateAttributes({ rawSrc: e.target.value, src: e.target.value })}
            />
            <button type="button" className="code-action-btn" onClick={() => setShowEdit(false)}>
              完成
            </button>
          </div>
        )}
      </NodeViewWrapper>
    );
  };

  return Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        rawSrc: {
          default: '',
        },
      };
    },
    addNodeView() {
      return ReactNodeViewRenderer(LocalImageNodeView);
    },
  }).configure({
    inline: true,
    allowBase64: true,
  });
}
