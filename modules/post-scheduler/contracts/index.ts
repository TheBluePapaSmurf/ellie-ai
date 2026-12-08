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

/** `now`: "Plan the drop now" — also the newest drop while it is still being made (its finished posts). */
export const ClaimInput = z.object({ now: z.boolean().optional() }).default({});
export type ClaimInput = z.infer<typeof ClaimInput>;
