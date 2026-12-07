import type { ScheduleRequest, StepResult } from '../messages';
import { schedulePost } from './steps';

/** Content script on TikTok Studio: waits for one schedule request from the service worker. */
let running = false;

chrome.runtime.onMessage.addListener((message: ScheduleRequest, _sender, sendResponse: (result: StepResult) => void) => {
  if (message?.type !== 'schedule') return false;
  if (running) {
    sendResponse({ outcome: 'blocked', step: 'tab', error: 'This tab is already scheduling a post' });
    return false;
  }
  running = true;
  void schedulePost(message.task, message.images, message.testMode)
    .then(sendResponse)
    .finally(() => {
      running = false;
    });
  return true;
});
