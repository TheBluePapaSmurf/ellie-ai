import { ownerOfKey } from './usage';

/**
 * Cloud Storage usage logs (bucket access logging): hourly CSV objects named
 * `<prefix>_usage_<YYYY>_<MM>_<DD>_<HH>_…_v0`, one line per request, quoted fields, a header line.
 * Docs: https://cloud.google.com/storage/docs/access-logs#format
 *
 * Egress = bytes sent (`sc_bytes`) for successful GETs of SIGNED URLs (`X-Goog-Signature` in the
 * URI): those are the browser and the Chrome extension downloading. The worker's own reads go
 * through the JSON API with its service account (same region, not internet egress) and are skipped.
 */

/** Log objects of one UTC day: `<prefix>_usage_2026_12_09_`. */
export const usageLogDayPrefix = (logPrefix: string, day: string): string => `${logPrefix}_usage_${day.replaceAll('-', '_')}_`;

/** Splits one CSV line with double-quoted fields (quotes doubled inside a field). */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      fields.push(field);
      field = '';
    } else field += c;
  }
  fields.push(field);
  return fields;
}

export interface EgressTally {
  /** UTC day → owner → bytes. */
  byDay: Map<string, Map<string, number>>;
  /** Signed downloads of objects without an owner (shared previews, extension zip). */
  unownedBytes: number;
}

/** Adds one usage-log object's signed downloads to the tally. */
export function tallyUsageLog(csv: string, tally: EgressTally = { byDay: new Map(), unownedBytes: 0 }): EgressTally {
  const lines = csv.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return tally;
  const header = parseCsvLine(lines[0]!);
  const col = (name: string) => header.indexOf(name);
  const [time, method, uri, status, bytes, object] = ['time_micros', 'cs_method', 'cs_uri', 'sc_status', 'sc_bytes', 'cs_object'].map(col);
  if ([time, method, uri, status, bytes, object].some((i) => i === undefined || i < 0)) return tally;
  for (const line of lines.slice(1)) {
    const f = parseCsvLine(line);
    if (f[method!] !== 'GET') continue;
    const code = Number(f[status!]);
    if (code !== 200 && code !== 206) continue;
    if (!/x-goog-signature=/i.test(f[uri!] ?? '')) continue;
    const sent = Number(f[bytes!]);
    if (!(sent > 0)) continue;
    let key = f[object!] ?? '';
    try {
      key = decodeURIComponent(key);
    } catch {
      // keep it as logged
    }
    const owner = ownerOfKey(key);
    if (!owner) {
      tally.unownedBytes += sent;
      continue;
    }
    const day = new Date(Number(f[time!]) / 1000).toISOString().slice(0, 10);
    let perOwner = tally.byDay.get(day);
    if (!perOwner) tally.byDay.set(day, (perOwner = new Map()));
    perOwner.set(owner, (perOwner.get(owner) ?? 0) + sent);
  }
  return tally;
}
