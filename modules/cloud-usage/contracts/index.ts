/**
 * Public contract of the cloud-usage module.
 *
 * Every user's cloud usage per UTC day: storage held (byte-days), bytes downloaded through signed
 * URLs (egress) and the time the API and the worker spent on their requests and jobs. Measured
 * for everyone (the admin sees who causes what); only custom-plan customers pay it (later phases).
 * Only numbers are stored, never content.
 */

/** Which service did the work. */
export type CloudService = 'api' | 'worker';

/** vCPUs and memory of a Cloud Run service (infra/gcp/deploy.sh). Compute time × these = vCPU- and GiB-seconds. */
export interface ServiceSize {
  vcpu: number;
  memoryGib: number;
}

export const SERVICE_SIZES: Record<CloudService, ServiceSize> = {
  api: { vcpu: 1, memoryGib: 1 },
  worker: { vcpu: 1, memoryGib: 2 },
};

/** Compute time → vCPU-seconds and GiB-seconds at each service's size. */
export function resourceSeconds(apiMs: number, workerMs: number): { vcpuSeconds: number; gibSeconds: number } {
  return {
    vcpuSeconds: (apiMs * SERVICE_SIZES.api.vcpu + workerMs * SERVICE_SIZES.worker.vcpu) / 1000,
    gibSeconds: (apiMs * SERVICE_SIZES.api.memoryGib + workerMs * SERVICE_SIZES.worker.memoryGib) / 1000,
  };
}

/** Records compute time for a user (buffered; never blocks or fails the request or job). */
export interface CloudMeter {
  addCompute(service: CloudService, userId: string, ms: number): void;
}

export const CLOUD_METER = Symbol('CLOUD_METER');

/** One user's usage on one UTC day, as stored. */
export interface CloudUsageRow {
  userId: string;
  /** UTC date, "2026-12-09". */
  day: string;
  /** Bytes held at the day's snapshot (= byte-days for that day); null = not counted yet. */
  storageBytes: number | null;
  /** Bytes sent through signed URLs; null = not measured (no usage logs). */
  egressBytes: number | null;
  apiMs: number;
  workerMs: number;
}

/** Read port for the admin console. */
export interface CloudUsageStats {
  byUserDay(since: Date): Promise<CloudUsageRow[]>;
}

export const CLOUD_USAGE_STATS = Symbol('CLOUD_USAGE_STATS');

export const GIB = 1024 ** 3;
