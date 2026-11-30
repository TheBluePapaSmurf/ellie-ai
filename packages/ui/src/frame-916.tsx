import type { ReactNode } from 'react';
import { cn } from './cn';

export interface Frame916Props {
  children?: ReactNode;
  /** Show the TikTok UI safe-area guides (right action rail, bottom caption zone). */
  guides?: boolean;
  className?: string;
  label?: string;
}

/**
 * The 9:16 vertical frame — Ellie's signature motif. Everything a seller makes ends up in this
 * shape, so empty states, previews and the auth hero all use it. Guides mirror the platform's
 * overlay zones (approximate; the editor uses the precise safe-area presets).
 */
export function Frame916({ children, guides = false, className, label }: Frame916Props) {
  return (
    <figure
      aria-label={label}
      className={cn(
        'relative aspect-[9/16] overflow-hidden rounded-[var(--radius-panel)] bg-surface ring-1 ring-line',
        className,
      )}
    >
      {children}
      {guides ? (
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute top-[9%] bottom-[20%] right-0 w-[16%] border-l border-dashed border-softbox" />
          <div className="absolute inset-x-0 bottom-0 h-[20%] border-t border-dashed border-softbox" />
        </div>
      ) : null}
    </figure>
  );
}
