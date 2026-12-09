import type { PostTaskDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { ShopImportDto } from '@ellie/mod-products/contracts/extension';

/** A downloaded image handed to the TikTok Studio content script (base64: messages are JSON). */
export interface TaskImage {
  name: string;
  type: string;
  base64: string;
}

/** How a post is handled: schedule (TikTok publishes it at its time) or draft (saved as a TikTok draft). */
export type PostMode = 'schedule' | 'draft';

/**
 * "Plan the drop now" when automatic planning is off: plans the newest drop (its posts as they
 * finish) and stops by itself once that drop is handled, after a long quiet spell, or on Stop.
 */
export interface ManualRound {
  mode: PostMode;
  startedAt: number;
  /** Last moment the round had something to do (start, or a post handled). */
  lastActiveAt: number;
  /** The button was just pressed: the first claim gives failed posts a fresh round. */
  retry: boolean;
}

export interface ScheduleRequest {
  type: 'schedule';
  task: PostTaskDto;
  images: TaskImage[];
  /** Fill in everything but stop before the final Schedule click. */
  testMode: boolean;
  /** Save as a TikTok draft instead of scheduling (everything filled in, product link included). */
  asDraft: boolean;
  /** Which sound to add; 'off' = none. */
  music: 'off' | MusicSource;
  /** "Rustig uploaden" (this computer): photos one at a time, calmer pauses. */
  slowUpload: boolean;
}

/** recommended: a royalty-free sound from TikTok's "For you" list, else from the royalty-free top 50; library: only the top 50. */
export type MusicSource = 'recommended' | 'library';

/** The sound added to a post ("Title – Artist"), or why none was (null + null = music off). */
export interface MusicResult {
  music: string | null;
  musicProblem: string | null;
}

/** Upload attempts the post needed (1 = the first went fine; 0/absent = it never got to the upload). */
export interface UploadInfo {
  uploadAttempts?: number;
}

export type StepResult =
  | ({ outcome: 'scheduled'; productLinked: boolean; linkProblem: string | null; savedAs: 'scheduled' | 'draft' } & MusicResult & UploadInfo)
  | ({ outcome: 'failed' | 'blocked'; step: string; error: string } & UploadInfo)
  | ({ outcome: 'tested'; productLinked: boolean; linkProblem: string | null; savedAs: 'scheduled' | 'draft' } & MusicResult & UploadInfo);

/** Service worker → Studio tab: is the content script there, and what does the page show? */
export interface PingRequest {
  type: 'ping';
}

/** form: the filled-in (or filling) post form; empty-upload: a fresh upload page; other: anything else. */
export type StudioPage = 'form' | 'empty-upload' | 'other';

export interface PingAnswer {
  page: StudioPage;
}

/** What would be reported once the final click saves the post (sent right before that click). */
export type FinalClick = Omit<Extract<StepResult, { outcome: 'scheduled' }>, 'outcome'>;

/** Studio tab → service worker, right before the final Schedule / Save draft click. */
export interface FinalClickMessage extends FinalClick {
  type: 'final-click';
  taskId: string;
}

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
  /** "Plan the drop now": a manual round for the newest drop, in this mode (settings stay as they are). */
  | { type: 'plan-now'; postMode: PostMode }
  /** Stops the manual round and automatic planning; the post in progress is finished first. */
  | { type: 'stop' }
  | { type: 'set-automatic'; automatic: boolean }
  | { type: 'set-post-mode'; postMode: PostMode }
  | { type: 'set-test-mode'; testMode: boolean }
  | { type: 'set-music'; music: boolean; musicSource: MusicSource }
  | { type: 'set-slow-upload'; slowUpload: boolean }
  | { type: 'disconnect' }
  | { type: 'shop-state' }
  | { type: 'shop-import' }
  | { type: 'showcase-sync' };

/** Service worker → Studio tab: read the creator's showcase list (read-only). */
export interface ShowcaseReadRequest {
  type: 'read-showcase';
}

export interface LogLine {
  at: string;
  text: string;
  tone: 'ok' | 'bad' | 'info';
}

export interface PopupState {
  connected: boolean;
  appUrl: string;
  automatic: boolean;
  postMode: PostMode;
  round: ManualRound | null;
  testMode: boolean;
  music: boolean;
  musicSource: MusicSource;
  slowUpload: boolean;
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
