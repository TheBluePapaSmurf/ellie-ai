'use client';

import { createAuthClient } from 'better-auth/react';
import { AUTH_BASE_PATH } from '../contracts';

/** Browser auth client. Same origin: the web app proxies /api/* to the API. */
export const authClient = createAuthClient({ basePath: AUTH_BASE_PATH });
