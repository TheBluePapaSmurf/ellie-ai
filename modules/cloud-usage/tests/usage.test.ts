import { describe, expect, it } from 'vitest';
import { attributeWorkTo, measureWork } from '@ellie/observability';
import { resourceSeconds } from '../contracts';
import { bytesPerOwner, computeField, ownerOfKey, parseComputeField, utcDay } from '../domain/usage';
import { parseCsvLine, tallyUsageLog, usageLogDayPrefix } from '../domain/usage-log';

describe('cloud usage', () => {
  it('knows whose object a key is; shared objects belong to nobody', () => {
    expect(ownerOfKey('users/u-1/generations/j/i.webp')).toBe('u-1');
    expect(ownerOfKey('uploads/u-2/abc')).toBe('u-2');
    expect(ownerOfKey('previews/styles/ugc.webp')).toBeNull();
    expect(ownerOfKey('users/')).toBeNull();
    expect(bytesPerOwner([
      { key: 'users/a/x', bytes: 100 },
      { key: 'uploads/a/y', bytes: 50 },
      { key: 'users/b/z', bytes: 7 },
      { key: 'extension/ellie.zip', bytes: 999 },
    ])).toEqual(new Map([['a', 150], ['b', 7]]));
  });

  it('turns compute time into vCPU- and GiB-seconds at each service’s size', () => {
    // API 1 vCPU / 1 GiB, worker 1 vCPU / 2 GiB.
    expect(resourceSeconds(30_000, 60_000)).toEqual({ vcpuSeconds: 90, gibSeconds: 150 });
    expect(utcDay(new Date('2026-12-09T23:59:59Z'))).toBe('2026-12-09');
  });

  it('round-trips the Redis field, refusing unknown services', () => {
    expect(parseComputeField(computeField('worker', 'user|odd'))).toEqual({ service: 'worker', userId: 'user|odd' });
    expect(parseComputeField('gpu|u')).toBeNull();
    expect(parseComputeField('nope')).toBeNull();
  });

  it('names the user of measured work from inside, also when it throws', async () => {
    const seen: [string | null, number][] = [];
    const record = (userId: string | null, ms: number) => void seen.push([userId, ms]);
    await measureWork(async () => attributeWorkTo('u-1'), record);
    await measureWork(async () => attributeWorkTo('ignored'), record, 'u-2'); // named up front: kept
    await expect(measureWork(async () => {
      attributeWorkTo('u-3');
      throw new Error('boom');
    }, record)).rejects.toThrow('boom');
    attributeWorkTo('outside'); // no-op
    expect(seen.map(([u]) => u)).toEqual(['u-1', 'u-2', 'u-3']);
    expect(seen.every(([, ms]) => ms >= 0)).toBe(true);
  });
});

describe('Cloud Storage usage logs', () => {
  const header = '"time_micros","c_ip","c_ip_type","c_ip_region","cs_method","cs_uri","sc_status","cs_bytes","sc_bytes","time_taken_micros","cs_host","cs_referer","cs_user_agent","s_request_id","cs_operation","cs_bucket","cs_object"';
  const at = (iso: string) => String(Date.parse(iso) * 1000);
  const line = (fields: { time: string; method?: string; uri: string; status?: number; bytes: number; agent?: string; object: string }) =>
    [fields.time, '1.2.3.4', '1', '', fields.method ?? 'GET', fields.uri, String(fields.status ?? 200), '0', String(fields.bytes), '10', 'storage.googleapis.com', '', fields.agent ?? 'Mozilla/5.0 (X11, Linux)', 'r', 'GET_Object', 'bucket', fields.object]
      .map((f) => `"${f.replaceAll('"', '""')}"`)
      .join(',');
  const signed = (key: string) => `/bucket/${key}?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=abc`;

  it('parses quoted CSV fields with commas and doubled quotes', () => {
    expect(parseCsvLine('"a","b,c","d ""e"""')).toEqual(['a', 'b,c', 'd "e"']);
    expect(usageLogDayPrefix('ellie-media', '2026-12-09')).toBe('ellie-media_usage_2026_12_09_');
  });

  it('counts only successful signed-URL downloads, per owner and UTC day', () => {
    const csv = [
      header,
      line({ time: at('2026-12-09T10:00:00Z'), uri: signed('users/u-1/a.webp'), bytes: 1_000, object: 'users/u-1/a.webp' }),
      line({ time: at('2026-12-09T23:59:00Z'), uri: signed('users/u-1/b.webp'), status: 206, bytes: 500, object: 'users%2Fu-1%2Fb.webp' }),
      line({ time: at('2026-12-10T00:01:00Z'), uri: signed('users/u-2/c.webp'), bytes: 300, object: 'users/u-2/c.webp' }),
      // Not counted: the worker's own read (JSON API, no signature), a 404, an upload, an empty answer.
      line({ time: at('2026-12-09T10:00:00Z'), uri: '/download/storage/v1/b/bucket/o/users%2Fu-1%2Fa.webp?alt=media', bytes: 1_000, object: 'users/u-1/a.webp' }),
      line({ time: at('2026-12-09T10:00:00Z'), uri: signed('users/u-1/x'), status: 404, bytes: 200, object: 'users/u-1/x' }),
      line({ time: at('2026-12-09T10:00:00Z'), method: 'PUT', uri: signed('uploads/u-1/y'), bytes: 50, object: 'uploads/u-1/y' }),
      line({ time: at('2026-12-09T10:00:00Z'), uri: signed('users/u-1/z'), bytes: 0, object: 'users/u-1/z' }),
      // Shared file: counted apart, for nobody.
      line({ time: at('2026-12-09T10:00:00Z'), uri: signed('previews/a.webp'), bytes: 40, object: 'previews/a.webp' }),
      '',
    ].join('\n');
    const tally = tallyUsageLog(csv);
    expect(tally.byDay).toEqual(new Map([
      ['2026-12-09', new Map([['u-1', 1_500]])],
      ['2026-12-10', new Map([['u-2', 300]])],
    ]));
    expect(tally.unownedBytes).toBe(40);
  });

  it('ignores a log without the expected columns', () => {
    expect(tallyUsageLog('"a","b"\n"1","2"').byDay.size).toBe(0);
    expect(tallyUsageLog('').byDay.size).toBe(0);
  });
});
