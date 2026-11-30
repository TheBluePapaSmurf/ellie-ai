'use client';

import * as Dropdown from '@radix-ui/react-dropdown-menu';
import type { ComponentProps } from 'react';
import { cn } from './cn';

/** Accessible dropdown menu (keyboard, focus management, Escape) styled with Ellie tokens. */
export const Menu = Dropdown.Root;
export const MenuTrigger = Dropdown.Trigger;

export function MenuContent({ className, sideOffset = 8, ...props }: ComponentProps<typeof Dropdown.Content>) {
  return (
    <Dropdown.Portal>
      <Dropdown.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-56 rounded-[var(--radius-panel)] bg-surface p-1.5 shadow-[0_16px_40px_-16px_rgba(27,29,42,0.3)] ring-1 ring-line',
          className,
        )}
        {...props}
      />
    </Dropdown.Portal>
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof Dropdown.Item>) {
  return (
    <Dropdown.Item
      className={cn(
        'flex cursor-default items-start gap-3 rounded-[var(--radius-control)] px-3 py-2.5 text-sm outline-none select-none',
        'data-[highlighted]:bg-backdrop data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60',
        className,
      )}
      {...props}
    />
  );
}

export function MenuSeparator() {
  return <Dropdown.Separator className="my-1.5 h-px bg-line" />;
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof Dropdown.Label>) {
  return <Dropdown.Label className={cn('px-3 py-2 text-sm', className)} {...props} />;
}
