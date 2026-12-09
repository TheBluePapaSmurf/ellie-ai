import type { AccountReadRequest, AccountSeenMessage, FinalClick, FinalClickMessage, PingAnswer, PingRequest, ProgressMessage, ScheduleRequest, ShowcaseReadRequest, StepResult, StudioPage } from '../messages';
import { readTikTokAccount, type AccountRead } from './account';
import { readShowcase, type ShowcaseRead } from '../showcase/reader';
import { STUDIO } from './selectors';
import { schedulePost } from './steps';

/** Content script on TikTok Studio: answers pings and handles one schedule request from the service worker. */
let running = false;

/** What the page shows: the post form, a fresh upload page (e.g. after saving), or something else. */
function studioPage(): StudioPage {
  if (document.querySelector(STUDIO.form)) return 'form';
  if (document.querySelector(STUDIO.fileInput)) return 'empty-upload';
  return 'other';
}

/** Tells the service worker, right before the final click, what the post will be once it is saved. */
async function announceFinalClick(taskId: string, click: FinalClick): Promise<void> {
  const message: FinalClickMessage = { type: 'final-click', taskId, ...click };
  await chrome.runtime.sendMessage(message);
}

/** The logged-in account; the page may need a few seconds before it knows (≤ 15 s). */
async function accountWithin(ms = 15_000): Promise<AccountRead> {
  const until = Date.now() + ms;
  for (;;) {
    const read = await readTikTokAccount();
    if (read.ok || Date.now() > until) return read;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

// Any Studio page the user opens tells the popup which TikTok account is logged in on this computer.
setTimeout(() => {
  void accountWithin(10_000).then((read) => {
    if (!read.ok) return;
    const message: AccountSeenMessage = { type: 'account-seen', account: read.account };
    return chrome.runtime.sendMessage(message);
  });
}, 2000);

chrome.runtime.onMessage.addListener((message: ScheduleRequest | ShowcaseReadRequest | PingRequest | AccountReadRequest, _sender, sendResponse: (result: StepResult | ShowcaseRead | PingAnswer | AccountRead) => void) => {
  if (message?.type === 'read-account') {
    void accountWithin().then(sendResponse);
    return true;
  }
  if (message?.type === 'ping') {
    sendResponse({ page: running ? 'form' : studioPage() });
    return false;
  }
  if (message?.type === 'read-showcase') {
    void readShowcase().then(sendResponse);
    return true;
  }
  if (message?.type !== 'schedule') return false;
  if (running) {
    sendResponse({ outcome: 'blocked', step: 'tab', error: 'This tab is already scheduling a post' });
    return false;
  }
  running = true;
  void schedulePost(message.task, message.images, {
    testMode: message.testMode,
    asDraft: message.asDraft,
    music: message.music ?? 'off',
    slowUpload: message.slowUpload === true,
    announce: (click) => announceFinalClick(message.task.id, click),
    onProgress: (phase, uploadAttempt) => {
      const progress: ProgressMessage = { type: 'progress', taskId: message.task.id, phase, uploadAttempt };
      void chrome.runtime.sendMessage(progress).catch(() => undefined);
    },
  })
    .then(sendResponse)
    .finally(() => {
      running = false;
    });
  return true;
});
