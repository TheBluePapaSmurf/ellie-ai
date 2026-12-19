'use client';

import type { ReactNode } from 'react';
import { cn } from './cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** A short line under the label (wide variant only). */
  hint?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  /** `cards`: larger choices with an icon and a hint (e.g. "what does this make?"). */
  variant?: 'pill' | 'cards';
  className?: string;
}

/** One choice out of a few, all visible at once (radio group with buttons). */
export function SegmentedControl<T extends string>({ label, value, onChange, options, variant = 'pill', className }: SegmentedControlProps<T>) {
  if (variant === 'cards') {
    return (
      <div role="radiogroup" aria-label={label} className={cn('grid gap-3 sm:grid-cols-2', className)}>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={option.disabled}
              onClick={() => onChange(option.value)}
              className={cn(
                'flex items-start gap-3 rounded-[var(--radius-control)] p-4 text-left ring-1 transition-colors ring-inset disabled:opacity-50',
                checked ? 'bg-cyc-soft ring-2 ring-cyc' : 'bg-surface ring-line hover:ring-ink-muted/50',
              )}
            >
              {option.icon ? <span className={cn('mt-0.5 shrink-0', checked ? 'text-cyc' : 'text-ink-muted')}>{option.icon}</span> : null}
              <span className="flex flex-col gap-0.5">
                <span className="text-[0.9375rem] font-semibold">{option.label}</span>
                {option.hint ? <span className="text-sm text-ink-muted">{option.hint}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label={label} className={cn('inline-flex flex-wrap gap-1 rounded-full bg-backdrop p-1 ring-1 ring-line', className)}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors disabled:opacity-50',
              checked ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-ink-muted hover:text-ink',
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
