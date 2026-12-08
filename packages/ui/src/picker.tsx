'use client';

import { Check, ChevronDown, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

export interface PickerOption {
  value: string;
  title: string;
  description?: string | null;
  /** Square photo shown on the tile (and in the field once chosen). */
  imageUrl?: string | null;
  /** Shown instead of a photo, e.g. for an "Automatic" choice. */
  icon?: ReactNode;
  /** Visible but not selectable (e.g. "coming soon"). */
  disabled?: boolean;
}

interface CommonProps {
  label: string;
  /** Title of the pop-up; defaults to the label. */
  dialogTitle?: string;
  options: readonly PickerOption[];
  /** Field text when nothing is chosen yet. */
  placeholder?: string;
  /** Short help text under the field. */
  hint?: string;
  /** Extra content at the bottom of the pop-up (e.g. a "manage" link). */
  footer?: ReactNode;
  closeLabel?: string;
  /** Shown above the tiles (e.g. a search field). */
  toolbar?: ReactNode;
  /** Shown under the tiles, inside the scroll area (e.g. a "load more" button). */
  more?: ReactNode;
  /** Shown instead of the tiles when there are no options (e.g. "nothing found"). */
  emptyText?: string;
}

export interface PickerFieldProps extends CommonProps {
  value: string | null;
  onChange: (value: string) => void;
  /** The chosen option when it isn't among `options` (e.g. filtered out by a search). */
  selectedOption?: PickerOption | null;
}

export interface MultiPickerFieldProps extends CommonProps {
  values: readonly string[];
  onChange: (values: string[]) => void;
  /** Most options that can be on at once. */
  max?: number;
  /** "2 of 3 chosen" style text for the pop-up header. */
  countLabel?: (count: number, max: number) => string;
  doneLabel?: string;
}

/**
 * A form field that opens a centred pop-up with choices as tiles. Closes with the close button,
 * a click on the dimmed background, Escape, or by choosing a tile. Uses the native modal dialog,
 * so focus stays inside while it is open and returns to the field afterwards.
 */
export function PickerField({ value, onChange, selectedOption, ...props }: PickerFieldProps) {
  const [open, setOpen] = useState(false);
  const selected =
    props.options.find((o) => o.value === value) ?? (selectedOption && selectedOption.value === value ? selectedOption : null);
  return (
    <PickerShell {...props} open={open} setOpen={setOpen} chosen={selected ? [selected] : []}>
      {(withImage) =>
        props.options.map((option) => (
          <PickerTile
            key={option.value}
            option={option}
            role="radio"
            selected={option.value === value}
            withImage={withImage}
            onSelect={() => {
              onChange(option.value);
              setOpen(false);
            }}
          />
        ))
      }
    </PickerShell>
  );
}

/** The same pop-up, for groups where several options can be on (tiles toggle; "Done" closes). */
export function MultiPickerField({ values, onChange, max = Infinity, countLabel, doneLabel = 'Done', ...props }: MultiPickerFieldProps) {
  const [open, setOpen] = useState(false);
  const chosen = props.options.filter((o) => values.includes(o.value));
  const full = values.length >= max;
  return (
    <PickerShell
      {...props}
      open={open}
      setOpen={setOpen}
      chosen={chosen}
      headerExtra={Number.isFinite(max) && countLabel ? <span className="text-sm text-ink-muted tabular-nums">{countLabel(values.length, max)}</span> : null}
      doneLabel={doneLabel}
    >
      {(withImage) =>
        props.options.map((option) => {
          const on = values.includes(option.value);
          return (
            <PickerTile
              key={option.value}
              option={{ ...option, disabled: option.disabled || (!on && full) }}
              role="checkbox"
              selected={on}
              withImage={withImage}
              onSelect={() => onChange(on ? values.filter((v) => v !== option.value) : [...values, option.value])}
            />
          );
        })
      }
    </PickerShell>
  );
}

function PickerShell({
  label,
  dialogTitle,
  options,
  placeholder,
  hint,
  footer,
  closeLabel = 'Close',
  toolbar,
  more,
  emptyText,
  open,
  setOpen,
  chosen,
  headerExtra,
  doneLabel,
  children,
}: CommonProps & {
  open: boolean;
  setOpen: (open: boolean) => void;
  chosen: readonly PickerOption[];
  headerExtra?: ReactNode;
  doneLabel?: string;
  children: (withImage: boolean) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const withImage = options.some((o) => o.imageUrl !== undefined);
  const summary = chosen.map((o) => o.title).join(', ');

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`${label}: ${summary || placeholder || ''}`}
        className="flex min-h-11 w-full items-center gap-3 rounded-[var(--radius-control)] bg-surface px-3 py-1.5 text-left ring-1 ring-line ring-inset hover:ring-ink-muted/50 focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none"
      >
        {chosen.length === 1 && chosen[0]!.imageUrl ? <img src={chosen[0]!.imageUrl} alt="" className="size-9 shrink-0 rounded-md object-cover" /> : null}
        {chosen.length > 1 ? (
          <span aria-hidden className="flex shrink-0">
            {chosen.slice(0, 3).map((o) =>
              o.imageUrl ? <img key={o.value} src={o.imageUrl} alt="" className="-ml-2 size-8 rounded-md object-cover ring-2 ring-surface first:ml-0" /> : null,
            )}
          </span>
        ) : null}
        <span className={cn('min-w-0 flex-1 truncate text-[0.9375rem]', !summary && 'text-ink-muted')}>{summary || placeholder}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-ink-muted" />
      </button>
      {hint ? <span className="text-xs text-ink-muted">{hint}</span> : null}

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        // A click on the dialog element itself (not its content) is a click on the dimmed backdrop.
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
        className="m-auto max-h-[85vh] w-[min(760px,calc(100vw-2rem))] overflow-hidden rounded-[var(--radius-panel)] bg-surface p-0 text-ink shadow-[0_24px_60px_-20px_rgba(27,29,42,0.45)] ring-1 ring-line backdrop:bg-ink/50 backdrop:backdrop-blur-[2px]"
      >
        {open ? (
          <div className="flex max-h-[85vh] flex-col">
            <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
              <h2 id={titleId} className="font-display text-lg font-semibold">
                {dialogTitle ?? label}
              </h2>
              <div className="flex items-center gap-3">
                {headerExtra}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className={cn(
                    'flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1',
                    doneLabel ? 'bg-ink text-white ring-ink' : 'ring-line hover:ring-ink-muted/50',
                  )}
                >
                  {doneLabel ? <Check aria-hidden className="size-4" /> : <X aria-hidden className="size-4" />}
                  {doneLabel ?? closeLabel}
                </button>
              </div>
            </header>
            {toolbar ? <div className="border-b border-line px-5 py-3">{toolbar}</div> : null}
            <div className="flex flex-col gap-4 overflow-y-auto p-5">
              {options.length === 0 && emptyText ? (
                <p className="py-6 text-center text-sm text-ink-muted">{emptyText}</p>
              ) : (
                <div role={doneLabel ? 'group' : 'radiogroup'} aria-labelledby={titleId} className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {children(withImage)}
                </div>
              )}
              {more}
            </div>
            {footer ? <footer className="border-t border-line px-5 py-3">{footer}</footer> : null}
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

function PickerTile({
  option,
  role,
  selected,
  withImage,
  onSelect,
}: {
  option: PickerOption;
  role: 'radio' | 'checkbox';
  selected: boolean;
  withImage: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={selected}
      aria-disabled={option.disabled || undefined}
      disabled={option.disabled}
      autoFocus={selected && role === 'radio'}
      onClick={onSelect}
      className={cn(
        option.disabled && 'cursor-not-allowed opacity-50',
        'relative flex flex-col gap-2 rounded-[var(--radius-control)] p-2 text-left ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-cyc focus-visible:outline-none',
        selected ? 'bg-cyc-soft ring-2 ring-cyc' : 'ring-line hover:ring-ink-muted/50',
      )}
    >
      {withImage ? (
        <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-md bg-backdrop text-ink-muted">
          {option.imageUrl ? <img src={option.imageUrl} alt="" loading="lazy" className="size-full object-cover" /> : option.icon}
        </span>
      ) : option.icon ? (
        <span className="px-0.5 text-cyc [&>svg]:size-5">{option.icon}</span>
      ) : null}
      <span className="flex flex-col gap-0.5 px-0.5 pr-6">
        <span className="text-sm leading-snug font-medium">{option.title}</span>
        {option.description ? <span className="line-clamp-3 text-xs leading-snug text-ink-muted">{option.description}</span> : null}
      </span>
      {selected ? <Check aria-hidden className="absolute top-3 right-3 size-5 rounded-full bg-cyc p-0.5 text-white" /> : null}
    </button>
  );
}
