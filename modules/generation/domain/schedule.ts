/**
 * Spreads a batch over time so a 200-image job doesn't hit the provider all at once: the first
 * `burst` items start immediately, the rest follow at the model's sustainable rate. The shared
 * limiter still enforces the hard limits; staggering just avoids needless deferrals.
 */
export function staggerOffsetsMs(count: number, rateLimitRpm: number, maxConcurrency: number): number[] {
  const burst = Math.max(1, Math.min(maxConcurrency, rateLimitRpm));
  const spacing = 60_000 / Math.max(1, rateLimitRpm);
  return Array.from({ length: count }, (_, i) => (i < burst ? 0 : Math.round((i - burst + 1) * spacing)));
}
