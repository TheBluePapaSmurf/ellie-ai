import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { ShopImportDto } from '@ellie/mod-products/contracts/extension';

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
  | { outcome: 'scheduled'; productLinked: boolean; linkProblem: string | null; savedAs: 'scheduled' | 'draft' }
  | { outcome: 'failed' | 'blocked'; step: string; error: string }
  | { outcome: 'tested'; productLinked: boolean; linkProblem: string | null; savedAs: 'scheduled' | 'draft' };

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
  | { type: 'disconnect' }
  | { type: 'shop-state' }
  | { type: 'shop-import' };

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

/** The TikTok Shop block of the popup: the seller's connection and their newest product import. */
export interface ShopState {
  /** TikTok Shop can be connected in this Ellie environment. */
  available: boolean;
  demo: boolean;
  /** Null = not connected. */
  shopName: string | null;
  needsReconnect: boolean;
  latest: ShopImportDto | null;
  /** Ellie couldn't be asked (offline, token revoked, …). */
  error: string | null;
  /** The last action didn't work (e.g. too many imports this hour); the rest of the block stays. */
  notice: string | null;
}
