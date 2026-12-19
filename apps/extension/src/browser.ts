/** Set per build by build.mjs (esbuild `define`). Tests run without it: Chrome. */
declare const __BROWSER__: 'chrome' | 'firefox' | undefined;

export type Browser = 'chrome' | 'firefox';

export const BROWSER: Browser = typeof __BROWSER__ !== 'undefined' && __BROWSER__ === 'firefox' ? 'firefox' : 'chrome';

/** For texts the user reads ("in deze Chrome", "in deze Firefox"). */
export const BROWSER_NAME = BROWSER === 'firefox' ? 'Firefox' : 'Chrome';
