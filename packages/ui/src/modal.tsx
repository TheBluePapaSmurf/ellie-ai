'use client';

import { X } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

/**
 * Where floating layers (menus) render. A native modal dialog sits in the browser's top layer, so a
 * menu portalled to <body> would open BEHIND it; inside a Modal they portal into the dialog instead.
 */
export const LayerContainerContext = createContext<HTMLElement | null>(null);
export const useLayerContainer = () => useContext(LayerContainerContext);

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Next to the close button (e.g. a counter or a "Done" button). */
  headerExtra?: ReactNode;
  /** Replaces the default close button (e.g. a "Done" button). */
  closeButton?: ReactNode;
  closeLabel?: string;
  /** Fixed above the scrolling body (e.g. search and filters). */
  toolbar?: ReactNode;
  footer?: ReactNode;
  /** Width class; defaults to the picker width. */
  widthClassName?: string;
  children: ReactNode;
}

/**
 * Centred pop-up on the native modal dialog: focus stays inside, Escape and a click on the dimmed
 * background close it, focus returns to where it was. Content only renders while open.
 */
export function Modal({
  open,
  onClose,
  title,
  headerExtra,
  closeButton,
  closeLabel = 'Close',
  toolbar,
  footer,
  widthClassName = 'w-[min(760px,calc(100vw-2rem))]',
  children,
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={(el) => {
        dialog.current = el;
        setContainer(el);
      }}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        // Escape: let React state close it (the effect closes the element).
        e.preventDefault();
        // Escape in an open menu closes only that menu, not the whole pop-up.
        if (document.activeElement?.closest('[role="menu"]')) return;
        onClose();
      }}
      // A click on the dialog element itself (not its content) is a click on the dimmed backdrop.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        'm-auto max-h-[85vh] overflow-hidden rounded-[var(--radius-panel)] bg-surface p-0 text-ink shadow-[0_24px_60px_-20px_rgba(27,29,42,0.45)] ring-1 ring-line backdrop:bg-ink/50 backdrop:backdrop-blur-[2px]',
        widthClassName,
      )}
    >
      {open ? (
        <LayerContainerContext.Provider value={container}>
          <div className="flex max-h-[85vh] flex-col">
            <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
              <h2 id={titleId} className="font-display text-lg font-semibold">
                {title}
              </h2>
              <div className="flex items-center gap-3">
                {headerExtra}
                {closeButton ?? (
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 ring-line hover:ring-ink-muted/50"
                  >
                    <X aria-hidden className="size-4" />
                    {closeLabel}
                  </button>
                )}
              </div>
            </header>
            {toolbar ? <div className="border-b border-line px-5 py-3">{toolbar}</div> : null}
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-5">{children}</div>
            {footer ? <footer className="border-t border-line px-5 py-3">{footer}</footer> : null}
          </div>
        </LayerContainerContext.Provider>
      ) : null}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** Destructive actions get the danger look. */
  danger?: boolean;
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A small yes/no pop-up for actions that need a second thought (deleting). Works inside a Modal too. */
export function ConfirmDialog({ open, title, body, confirmLabel, cancelLabel, danger, pending, error, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      widthClassName="w-[min(440px,calc(100vw-2rem))]"
      closeButton={<span />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button onClick={onConfirm} disabled={pending} className={danger ? 'bg-danger text-white hover:bg-danger/90' : undefined}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="text-sm text-ink-muted">{body}</div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
