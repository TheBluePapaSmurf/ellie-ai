import type { FinalClick, FinalClickMessage, PingAnswer, PingRequest, ScheduleRequest, ShowcaseReadRequest, StepResult, StudioPage } from '../messages';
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

chrome.runtime.onMessage.addListener((message: ScheduleRequest | ShowcaseReadRequest | PingRequest, _sender, sendResponse: (result: StepResult | ShowcaseRead | PingAnswer) => void) => {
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
  })
    .then(sendResponse)
    .finally(() => {
      running = false;
    });
  return true;
});
