'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type { z } from 'zod';

type FieldErrors = Partial<Record<string, string>>;

interface AuthErrorLike {
  code?: string;
  status?: number;
}

const KNOWN_ERRORS = ['INVALID_EMAIL_OR_PASSWORD', 'USER_ALREADY_EXISTS', 'TOO_MANY_REQUESTS'] as const;

/**
 * Shared form logic for sign-in and sign-up: validate with the contract schema, call the auth
 * action, map server error codes to copy, then go to the dashboard. Written once, used twice.
 */
export function useAuthForm<S extends z.ZodType>(
  schema: S,
  submit: (values: z.infer<S>) => Promise<{ error: AuthErrorLike | null }>,
  redirectTo = '/dashboard',
) {
  const router = useRouter();
  const t = useTranslations('auth.errors');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = schema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});
    setPending(true);
    try {
      const { error } = await submit(parsed.data);
      if (error) {
        setFormError(t(toErrorKey(error)));
        return;
      }
      router.replace(redirectTo);
      router.refresh();
    } catch {
      setFormError(t('generic'));
    } finally {
      setPending(false);
    }
  }

  return { onSubmit, fieldErrors, formError, pending };
}

function toErrorKey(error: AuthErrorLike): (typeof KNOWN_ERRORS)[number] | 'generic' {
  if (error.status === 429) return 'TOO_MANY_REQUESTS';
  const code = error.code ?? '';
  if (code.startsWith('USER_ALREADY_EXISTS')) return 'USER_ALREADY_EXISTS';
  return (KNOWN_ERRORS as readonly string[]).includes(code)
    ? (code as (typeof KNOWN_ERRORS)[number])
    : 'generic';
}
