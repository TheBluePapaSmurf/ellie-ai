import { AsyncLocalStorage } from 'node:async_hooks';

interface WorkScope {
  userId: string | null;
}

const scope = new AsyncLocalStorage<WorkScope>();

/**
 * Runs `fn` and reports how long it took and for whom, also when it throws. Code deep inside
 * (a job processor that loads its row) names the user with `attributeWorkTo`; the caller may name
 * one up front. Used to meter compute time per user (cloud-usage) without passing ids around.
 */
export async function measureWork<T>(fn: () => Promise<T>, onDone: (userId: string | null, ms: number) => void, userId: string | null = null): Promise<T> {
  const state: WorkScope = { userId };
  const start = performance.now();
  try {
    return await scope.run(state, fn);
  } finally {
    onDone(state.userId, performance.now() - start);
  }
}

/** Names the user the current measured work is for (the first name wins). No-op outside `measureWork`. */
export function attributeWorkTo(userId: string): void {
  const state = scope.getStore();
  if (state && state.userId === null) state.userId = userId;
}
