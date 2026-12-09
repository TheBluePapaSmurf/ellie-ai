import { z } from 'zod';

export * from './extension';

export const TaskResultInput = z.discriminatedUnion('outcome', [
  /** Scheduled in TikTok Studio. */
  /** Scheduled in TikTok Studio, or saved there as a draft (no product link found). */
  z.object({
    outcome: z.literal('scheduled'),
    productLinked: z.boolean(),
    linkProblem: z.string().trim().max(300).nullish(),
    savedAs: z.enum(['scheduled', 'draft']).default('scheduled'),
    music: z.string().trim().max(200).nullish(),
    musicProblem: z.string().trim().max(300).nullish(),
  }),
  /** Something went wrong in Studio; counts as an attempt. */
  z.object({ outcome: z.literal('failed'), step: z.string().trim().max(60), error: z.string().trim().max(500) }),
  /** The extension couldn't start (logged out of TikTok, tab closed): the claim is given back. */
  z.object({ outcome: z.literal('blocked'), step: z.string().trim().max(60), error: z.string().trim().max(500) }),
]);
export type TaskResultInput = z.infer<typeof TaskResultInput>;

/**
 * `now`: also the newest drop while it is still being made (its finished posts); the extension
 * sends it for "Plan the drop now" and while that manual round runs.
 * `retry`: the user pressed the button: failed posts get a fresh round of attempts.
 */
export const ClaimInput = z.object({ now: z.boolean().optional(), retry: z.boolean().optional() }).default({});
export type ClaimInput = z.infer<typeof ClaimInput>;

/** Confirms (or replaces) the TikTok account this Ellie account schedules for. */
export const LinkTikTokAccountInput = z.object({
  handle: z
    .string()
    .trim()
    .transform((handle) => handle.replace(/^@+/, '').toLowerCase())
    .pipe(z.string().regex(/^[a-z0-9._]{2,30}$/, 'Not a TikTok handle')),
  displayName: z.string().trim().max(100).nullish(),
});
export type LinkTikTokAccountInput = z.infer<typeof LinkTikTokAccountInput>;
