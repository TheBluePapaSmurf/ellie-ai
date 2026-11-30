import type { Metadata } from 'next';
import { SignInForm } from '@ellie/mod-auth/ui';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return <SignInForm />;
}
