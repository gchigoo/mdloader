import React, { useEffect, useRef, useState } from 'react';
import { tauriApi } from '../api/tauri';

export type ModalState =
  | { type: 'none' }
  | {
      type: 'unsaved';
      fileName: string;
      onSave: () => Promise<void>;
      onDiscard: () => void;
      onCancel: () => void;
    }
  | {
      type: 'newFile';
      onConfirm: (fileName: string) => Promise<void>;
    }
  | {
      type: 'renameFile';
      currentName: string;
      onConfirm: (newName: string) => Promise<void>;
    }
  | {
      type: 'deleteFile';
      fileName: string;
      onConfirm: () => Promise<void>;
    }
  | {
      type: 'conflict';
      fileName: string;
      onOverwrite: () => Promise<void>;
      onReload: () => Promise<void>;
    }
  | {
      type: 'link';
      initialUrl: string;
      onConfirm: (url: string) => void;
    }
  | {
      type: 'image';
      baseDir: string | null;
      onConfirm: (src: string, alt: string) => void;
    };

interface PromptModalProps {
  modal: ModalState;
  onClose: () => void;
}

export const PromptModal: React.FC<PromptModalProps> = ({ modal, onClose }) => {
  const [val1, setVal1] = useState('');
  const [val2, setVal2] = useState('');
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (modal.type === 'newFile') {
      setVal1('');
    } else if (modal.type === 'renameFile') {
      setVal1(modal.currentName);
    } else if (modal.type === 'link') {
      setVal1(modal.initialUrl);
    } else if (modal.type === 'image') {
      setVal1('');
      setVal2('');
    }
    if (modal.type !== 'none') {
      window.setTimeout(() => {
        firstInputRef.current?.focus();
        if (modal.type === 'renameFile') {
          firstInputRef.current?.select();
        }
      }, 20);
    }
  }, [modal]);

  if (modal.type === 'none') return null;

  if (modal.type === 'unsaved') {
    return (
      <div className="modal-backdrop">
        <div className="modal-card" role="dialog" aria-modal="true">
          <h3 className="modal-title">保存对“{modal.fileName}”的更改？</h3>
          <p className="modal-text">如果不保存，您最近的编辑内容将会丢失。</p>
          <div className="modal-actions">
            <button
              type="button"
              className="btn-danger"
              onClick={() => {
                onClose();
                modal.onDiscard();
              }}
            >
              不保存
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                onClose();
                modal.onCancel();
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                onClose();
                await modal.onSave();
              }}
            >
              保存
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (modal.type === 'conflict') {
    return (
      <div className="modal-backdrop">
        <div className="modal-card" role="dialog" aria-modal="true">
          <h3 className="modal-title">“{modal.fileName}”已在外部被修改</h3>
          <p className="modal-text">
            文件在打开后被其他程序修改过。覆盖会丢失外部的修改；重新加载会丢失你在这里未保存的修改。
          </p>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={async () => {
                onClose();
                await modal.onReload();
              }}
            >
              重新加载
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={async () => {
                onClose();
                await modal.onOverwrite();
              }}
            >
              覆盖保存
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (modal.type === 'deleteFile') {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="modal-card"
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.stopPropagation()}
        >
          <h3 className="modal-title">确认删除文件？</h3>
          <p className="modal-text">
            确定要删除 <strong>{modal.fileName}</strong> 吗？文件会被移入回收站。
          </p>
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-danger"
              onClick={async () => {
                await modal.onConfirm();
                onClose();
              }}
            >
              删除
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {modal.type === 'newFile' && (
          <>
            <h3 className="modal-title">新建 Markdown 文件</h3>
            <input
              ref={firstInputRef}
              type="text"
              className="modal-input"
              placeholder="例如：notes.md"
              value={val1}
              onChange={(e) => setVal1(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && val1.trim()) {
                  await modal.onConfirm(val1.trim());
                  onClose();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  if (!val1.trim()) return;
                  await modal.onConfirm(val1.trim());
                  onClose();
                }}
              >
                创建
              </button>
            </div>
          </>
        )}

        {modal.type === 'renameFile' && (
          <>
            <h3 className="modal-title">重命名文件</h3>
            <input
              ref={firstInputRef}
              type="text"
              className="modal-input"
              placeholder="输入新文件名..."
              value={val1}
              onChange={(e) => setVal1(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && val1.trim()) {
                  await modal.onConfirm(val1.trim());
                  onClose();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  if (!val1.trim()) return;
                  await modal.onConfirm(val1.trim());
                  onClose();
                }}
              >
                重命名
              </button>
            </div>
          </>
        )}

        {modal.type === 'link' && (
          <>
            <h3 className="modal-title">插入 / 编辑超链接</h3>
            <input
              ref={firstInputRef}
              type="text"
              className="modal-input"
              placeholder="https://github.com"
              value={val1}
              onChange={(e) => setVal1(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  modal.onConfirm(val1.trim());
                  onClose();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  modal.onConfirm(val1.trim());
                  onClose();
                }}
              >
                确定
              </button>
            </div>
          </>
        )}

        {modal.type === 'image' && (
          <>
            <h3 className="modal-title">插入图片</h3>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                ref={firstInputRef}
                type="text"
                className="modal-input"
                placeholder="图片路径或 URL (例如 ./assets/pic.png)"
                value={val1}
                onChange={(e) => setVal1(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && val1.trim()) {
                    modal.onConfirm(val1.trim(), val2.trim());
                    onClose();
                  } else if (e.key === 'Escape') {
                    onClose();
                  }
                }}
              />
              <button
                type="button"
                className="btn-secondary"
                style={{ flexShrink: 0 }}
                onClick={async () => {
                  const picked = await tauriApi.pickImageDialog(modal.baseDir).catch(() => null);
                  if (picked) setVal1(picked);
                }}
              >
                浏览...
              </button>
            </div>
            <input
              type="text"
              className="modal-input"
              placeholder="图片说明 (alt，可选)"
              value={val2}
              onChange={(e) => setVal2(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && val1.trim()) {
                  modal.onConfirm(val1.trim(), val2.trim());
                  onClose();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  if (!val1.trim()) return;
                  modal.onConfirm(val1.trim(), val2.trim());
                  onClose();
                }}
              >
                插入
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
