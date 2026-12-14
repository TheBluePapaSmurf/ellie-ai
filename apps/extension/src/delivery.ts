import type { FinalClick, StepResult, StudioPage } from './messages';

/**
 * How one post's outcome is decided when the Studio tab stops answering (pure, tested).
 *
 * The content script announces itself right before the final Schedule / Save draft click. Before
 * that announcement nothing was saved, so trying again is safe (`blocked`). After it, TikTok may
 * have saved the post: it only counts as done when the tab left the form (another page, or the
 * empty upload page after a reload); otherwise it is `unconfirmed` and Ellie never hands it out
 * again, because a second try could make the post twice.
 */

/** How long the service worker watches the tab after contact was lost past the final click. */
export const LOST_CONTACT_WAIT_MS = 20_000;

/** The URL is still TikTok Studio's upload form. */
export function onUploadForm(url: string | undefined): boolean {
  return Boolean(url && url.includes('/tiktokstudio/upload'));
}

/** The tab no longer shows the filled-in form: TikTok moved on after saving. */
export function leftForm(url: string | undefined, page: StudioPage | null): boolean {
  if (url !== undefined && !onUploadForm(url)) return true;
  return page === 'empty-upload' || page === 'other';
}

export function outcomeAfterLostContact(finalClick: FinalClick | null, left: boolean, reason: string): StepResult {
  if (!finalClick) return { outcome: 'blocked', step: 'tab', error: reason };
  if (left) {
    const { productLinked, linkProblem, savedAs, music, musicProblem, uploadAttempts, waits, description } = finalClick;
    return { outcome: 'scheduled', productLinked, linkProblem, savedAs, music, musicProblem, uploadAttempts, waits, description };
  }
  return {
    outcome: 'failed',
    step: 'unconfirmed',
    uploadAttempts: finalClick.uploadAttempts,
    error: `Contact with TikTok Studio was lost right after “${finalClick.savedAs === 'draft' ? 'Save draft' : 'Schedule'}”. Check TikTok Studio: Ellie won’t try this post again.`,
  };
}
