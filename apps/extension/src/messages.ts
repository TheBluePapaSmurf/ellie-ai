import type { PostTaskDto, SchedulerAccountDto, TikTokAccountDto } from '@ellie/mod-post-scheduler/contracts/extension';
import type { TikTokAccount } from './studio/account';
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
  /** Posts the confirmation screen announced (for "Post 3 van 25"); absent = unknown. */
  planned?: number;
  /** Posts this round has handled so far (each post once, also when it was tried twice). */
  handled?: number;
  /** Ids of the posts this round handled (a post retried after a crash counts once). */
  handledIds?: string[];
}

/** Where the post in progress is, for the popup ("Post 3 van 25 – foto’s uploaden…"). */
export type ProgressPhase = 'opening' | 'account' | 'upload' | 'description' | 'music' | 'product' | 'time' | 'saving';

export interface Progress {
  taskId: string;
  productName: string;
  index: number;
  total: number | null;
  phase: ProgressPhase;
  /** Upload attempt (1–3) while uploading. */
  uploadAttempt: number;
}

/** Studio tab → service worker while it fills in a post. */
export interface ProgressMessage {
  type: 'progress';
  taskId: string;
  phase: ProgressPhase;
  uploadAttempt?: number;
}

/** What the last round achieved, shown in the popup until the next one starts. */
export interface RoundSummary {
  at: string;
  mode: PostMode;
  scheduled: number;
  drafts: number;
  failed: { productName: string; reason: string }[];
  unconfirmed: { productName: string; reason: string }[];
  /** Why the round stopped early (wrong TikTok account, Stop, …), or null when it finished. */
  stoppedBecause: string | null;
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
  /** How long the post waited for TikTok, per kind of step ("upload 4.2 s · description 1.1 s"). */
  waits?: string;
  /** The text in TikTok’s description field right before the final click (sent to Ellie for diagnostics). */
  description?: string;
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

/** Service worker → Studio tab: which TikTok account is logged in? (answers an AccountRead) */
export interface AccountReadRequest {
  type: 'read-account';
}

/** Studio tab → service worker, when a Studio page loads: the account it shows (for the popup header). */
export interface AccountSeenMessage {
  type: 'account-seen';
  account: TikTokAccount;
}

/** The logged-in TikTok account as the extension last saw it in TikTok Studio. */
export interface SeenAccount extends TikTokAccount {
  at: string;
}

/** For the confirmation screen: both accounts, checked just now in a background Studio tab. */
export interface AccountCheck {
  ellie: SchedulerAccountDto['ellie'] | null;
  linked: TikTokAccountDto | null;
  /** Null when Studio didn't show the account (logged out?): `error` says why. */
  seen: TikTokAccount | null;
  error: string | null;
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
  /** Opens Studio in a background tab and reads the logged-in account (confirmation screen). */
  | { type: 'check-account' }
  /** "This TikTok account belongs to this Ellie account" (first time, or a deliberate change). */
  | { type: 'link-account'; handle: string; displayName: string | null }
  | { type: 'unlink-account' }
  /** The newest drop's numbers (status line, confirmation screen). */
  | { type: 'overview' }
  /** The first-time explanation was read. */
  | { type: 'onboarded' }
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
  /** Who is connected: the Ellie account (null until Ellie answered) and the linked TikTok account. */
  account: SchedulerAccountDto | null;
  /** The TikTok account last seen in Studio on this computer. */
  tiktokSeen: SeenAccount | null;
  /** Why the last round stopped because of the TikTok account (shown until it's solved). */
  accountProblem: string | null;
  progress: Progress | null;
  summary: RoundSummary | null;
  onboarded: boolean;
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
