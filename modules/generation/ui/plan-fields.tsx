'use client';

import { ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@ellie/ui';

/** Form fields shared by the AI-written plans the Studio lets users edit (carousel, chat). */

export function Line({ label, value, max, error, onChange, hideLabel }: { label: string; value: string; max: number; error?: string; onChange: (v: string) => void; hideLabel?: boolean }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1', hideLabel && 'flex-1')}>
      <span className={cn('text-xs font-semibold text-ink-muted', hideLabel && 'sr-only')}>{label}</span>
      <input
        value={value}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={cn('h-10 rounded-[var(--radius-control)] bg-surface px-3 text-sm ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none', error && 'ring-danger')}
      />
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </label>
  );
}

export function Area({ label, hint, value, max, rows, error, onChange }: { label: string; hint?: string; value: string; max: number; rows: number; error?: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ink-muted">{label}</span>
      <textarea
        value={value}
        maxLength={max}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
        className={cn('resize-y rounded-[var(--radius-control)] bg-surface px-3 py-2 text-sm ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none', error && 'ring-danger')}
      />
      {error ? <span className="text-xs text-danger">{error}</span> : hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}
    </label>
  );
}

/** A long description for the image model, folded away so the copy stays in focus. */
export function FoldedArea({ title, label, value, max, error, onChange }: { title: string; label: string; value: string; max: number; error?: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(Boolean(error));
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <button type="button" aria-expanded={open || Boolean(error)} onClick={() => setOpen((o) => !o)} className="flex items-center justify-between text-left text-xs font-semibold text-ink-muted hover:text-ink">
        {title}
        <ChevronDown aria-hidden className={cn('size-4 transition-transform', (open || error) && 'rotate-180')} />
      </button>
      {open || error ? <Area label={label} value={value} max={max} rows={4} error={error} onChange={onChange} /> : null}
    </div>
  );
}

export function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] text-ink-muted ring-1 ring-line hover:text-ink disabled:opacity-40"
    >
      {children}
    </button>
  );
}
