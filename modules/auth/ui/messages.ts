/** English UI copy for the auth module (namespace "auth"). Other locales add a sibling object. */
export const authMessages = {
  auth: {
    signIn: {
      title: 'Welcome back',
      intro: 'Sign in to pick up where you left off.',
      submit: 'Sign in',
      pending: 'Signing in…',
      switchPrompt: 'New to Ellie?',
      switchLink: 'Create an account',
    },
    signUp: {
      title: 'Create your account',
      intro: 'Turn your product photos into ready-to-post TikTok Shop content.',
      submit: 'Create account',
      pending: 'Creating account…',
      switchPrompt: 'Already have an account?',
      switchLink: 'Sign in',
    },
    fields: {
      name: 'Your name',
      email: 'Email',
      password: 'Password',
      passwordHint: 'At least 8 characters.',
    },
    errors: {
      INVALID_EMAIL_OR_PASSWORD: 'That email and password don’t match. Check both and try again.',
      USER_ALREADY_EXISTS: 'An account with this email already exists. Sign in instead.',
      TOO_MANY_REQUESTS: 'Too many attempts. Wait a minute, then try again.',
      generic: 'Ellie couldn’t reach the server. Check your connection and try again.',
    },
    signOut: 'Sign out',
  },
} as const;
