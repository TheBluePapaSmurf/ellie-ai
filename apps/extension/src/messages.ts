import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';

/** A downloaded image handed to the TikTok Studio content script (base64: messages are JSON). */
export interface TaskImage {
  name: string;
  type: string;
  base64: string;
}

export interface ScheduleRequest {
  type: 'schedule';
  task: PostTaskDto;
  images: TaskImage[];
  /** Fill in everything but stop before the final Schedule click. */
  testMode: boolean;
}

export type StepResult =
  | { outcome: 'scheduled'; productLinked: boolean }
  | { outcome: 'failed' | 'blocked'; step: string; error: string }
  | { outcome: 'tested'; productLinked: boolean };

/** From the connect page's content script. */
export interface TokenMessage {
  type: 'token';
  token: string;
  appUrl: string;
}

/** From the popup. */
export type PopupMessage =
  | { type: 'state' }
  | { type: 'run-now' }
  | { type: 'set-enabled'; enabled: boolean }
  | { type: 'set-test-mode'; testMode: boolean }
  | { type: 'disconnect' };

export interface LogLine {
  at: string;
  text: string;
  tone: 'ok' | 'bad' | 'info';
}

export interface PopupState {
  connected: boolean;
  appUrl: string;
  enabled: boolean;
  testMode: boolean;
  busy: boolean;
  log: LogLine[];
}
