import type { ScheduleRequest, ShowcaseReadRequest, StepResult } from '../messages';
import { readShowcase, type ShowcaseRead } from '../showcase/reader';
import { schedulePost } from './steps';

/** Content script on TikTok Studio: waits for one schedule request from the service worker. */
let running = false;

chrome.runtime.onMessage.addListener((message: ScheduleRequest | ShowcaseReadRequest, _sender, sendResponse: (result: StepResult | ShowcaseRead) => void) => {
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
  void schedulePost(message.task, message.images, message.testMode, message.asDraft, message.music ?? 'off')
    .then(sendResponse)
    .finally(() => {
      running = false;
    });
  return true;
});
