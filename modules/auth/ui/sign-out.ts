'use client';

import { authClient } from './auth-client';

/** Ends the session and hard-navigates to /login so no cached private data stays on screen. */
export async function signOutAndLeave(): Promise<void> {
  await authClient.signOut();
  window.location.assign('/login');
}
