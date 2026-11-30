import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
}

/** Labelled input with an accessible error/hint message. */
export function TextField({ label, error, hint, className, id, ...props }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={cn(
          'h-11 rounded-[var(--radius-control)] bg-surface px-3 text-[0.9375rem] text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted/70',
          'focus:ring-2 focus:ring-cyc focus:outline-none',
          error && 'ring-danger',
          className,
        )}
        {...props}
      />
      {message ? (
        <p id={messageId} className={cn('text-sm', error ? 'text-danger' : 'text-ink-muted')}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  /** Small text next to the label, e.g. "Optional". */
  labelNote?: string;
  error?: string;
  hint?: string;
}

export function TextAreaField({ label, labelNote, error, hint, className, id, ...props }: TextAreaFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-ink">
        {label}
        {labelNote ? <span className="ml-2 font-normal text-ink-muted">{labelNote}</span> : null}
      </label>
      <textarea
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={cn(
          'min-h-28 rounded-[var(--radius-control)] bg-surface px-3 py-2.5 text-[0.9375rem] text-ink ring-1 ring-line ring-inset placeholder:text-ink-muted/70',
          'focus:ring-2 focus:ring-cyc focus:outline-none',
          error && 'ring-danger',
          className,
        )}
        {...props}
      />
      {message ? (
        <p id={messageId} className={cn('text-sm', error ? 'text-danger' : 'text-ink-muted')}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-[var(--radius-control)] bg-danger-soft px-3 py-2.5 text-sm text-danger">
      {message}
    </p>
  );
}
