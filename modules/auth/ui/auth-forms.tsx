'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button, FormError, TextField } from '@ellie/ui';
import { SignInInput, SignUpInput } from '../contracts';
import { authClient } from './auth-client';
import { useAuthForm } from './use-auth-form';

export function SignInForm() {
  const t = useTranslations('auth');
  const form = useAuthForm(SignInInput, (values) => authClient.signIn.email(values));

  return (
    <AuthFormLayout
      title={t('signIn.title')}
      intro={t('signIn.intro')}
      switchPrompt={t('signIn.switchPrompt')}
      switchLink={t('signIn.switchLink')}
      switchHref="/signup"
    >
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <FormError message={form.formError} />
        <TextField name="email" type="email" autoComplete="email" label={t('fields.email')} error={form.fieldErrors.email} />
        <TextField name="password" type="password" autoComplete="current-password" label={t('fields.password')} error={form.fieldErrors.password} />
        <Button type="submit" size="lg" disabled={form.pending} className="mt-2">
          {form.pending ? t('signIn.pending') : t('signIn.submit')}
        </Button>
      </form>
    </AuthFormLayout>
  );
}

export function SignUpForm() {
  const t = useTranslations('auth');
  const form = useAuthForm(SignUpInput, (values) => authClient.signUp.email(values));

  return (
    <AuthFormLayout
      title={t('signUp.title')}
      intro={t('signUp.intro')}
      switchPrompt={t('signUp.switchPrompt')}
      switchLink={t('signUp.switchLink')}
      switchHref="/login"
    >
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <FormError message={form.formError} />
        <TextField name="name" autoComplete="name" label={t('fields.name')} error={form.fieldErrors.name} />
        <TextField name="email" type="email" autoComplete="email" label={t('fields.email')} error={form.fieldErrors.email} />
        <TextField
          name="password"
          type="password"
          autoComplete="new-password"
          label={t('fields.password')}
          hint={t('fields.passwordHint')}
          error={form.fieldErrors.password}
        />
        <Button type="submit" size="lg" disabled={form.pending} className="mt-2">
          {form.pending ? t('signUp.pending') : t('signUp.submit')}
        </Button>
      </form>
    </AuthFormLayout>
  );
}

function AuthFormLayout(props: {
  title: string;
  intro: string;
  switchPrompt: string;
  switchLink: string;
  switchHref: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex w-full max-w-sm flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em]">{props.title}</h1>
        <p className="text-ink-muted">{props.intro}</p>
      </div>
      {props.children}
      <p className="text-sm text-ink-muted">
        {props.switchPrompt}{' '}
        <Link href={props.switchHref} className="font-medium text-cyc underline-offset-4 hover:underline">
          {props.switchLink}
        </Link>
      </p>
    </div>
  );
}
