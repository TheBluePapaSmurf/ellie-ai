'use client';

import { useQuery } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApiError, FormError, apiFetch } from '@ellie/ui';
import { ADMIN_CLOUD_USAGE_API, type CloudUsageReportDto } from '../contracts';
import { AdminCloudCheck } from './admin-cloud-check';

/** Admin → Cloud: storage, egress and compute time per user per UTC day (measured for everyone). */
export function AdminCloudUsage() {
  const t = useTranslations('admin.cloud');
  const format = useFormatter();
  const [days, setDays] = useState(7);
  const report = useQuery({ queryKey: ['admin', 'cloud-usage', days], queryFn: () => apiFetch<CloudUsageReportDto>(`${ADMIN_CLOUD_USAGE_API}?days=${days}`) });
  const data = report.data;
  const gb = (v: number | null) => (v === null ? '—' : `${format.number(v, { maximumFractionDigits: v < 1 ? 3 : 1 })} GB`);
  const secs = (v: number) => (v === 0 ? '—' : v < 120 ? `${format.number(v, { maximumFractionDigits: 1 })} s` : `${format.number(v / 60, { maximumFractionDigits: 1 })} min`);
  const num = (v: number) => (v === 0 ? '—' : format.number(v, { maximumFractionDigits: 0 }));
  const date = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  return (
    <div className="flex flex-col gap-6">
      <AdminCloudCheck />
      <h2 className="mt-4 text-lg font-semibold">{t('usageTitle')}</h2>
      <p className="max-w-3xl text-ink-muted">{t('intro')}</p>
      <label className="flex items-center gap-2 self-start text-sm">
        <span className="text-ink-muted">{t('period')}</span>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="h-9 rounded-full bg-surface px-3 ring-1 ring-line">
          {[7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {t('days', { days: d })}
            </option>
          ))}
        </select>
      </label>
      {data && !data.egressMeasured ? <p className="max-w-3xl text-sm text-ink-muted">{t('noEgress')}</p> : null}
      {report.isError ? <FormError message={report.error instanceof ApiError ? report.error.message : String(report.error)} /> : null}
      {data && data.rows.length === 0 ? <p className="text-sm text-ink-muted">{t('empty')}</p> : null}
      {data && data.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-[var(--radius-panel)] bg-surface ring-1 ring-line">
          <table className="w-full min-w-[52rem] text-sm tabular-nums">
            <thead className="text-left text-xs text-ink-muted">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 font-medium">{t('columns.day')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('columns.user')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.storage')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.egress')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.api')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.worker')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.vcpu')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('columns.gib')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.rows.map((row) => (
                <tr key={`${row.userId}-${row.day}`}>
                  <td className="px-3 py-2 whitespace-nowrap">{date(row.day)}</td>
                  <td className="px-3 py-2">
                    <span className="block font-medium">{row.name ?? row.userId}</span>
                    {row.email ? <span className="block text-xs text-ink-muted">{row.email}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">{gb(row.storageGb)}</td>
                  <td className="px-3 py-2 text-right">{gb(row.egressGb)}</td>
                  <td className="px-3 py-2 text-right">{secs(row.apiSeconds)}</td>
                  <td className="px-3 py-2 text-right">{secs(row.workerSeconds)}</td>
                  <td className="px-3 py-2 text-right">{num(row.vcpuSeconds)}</td>
                  <td className="px-3 py-2 text-right">{num(row.gibSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-xs text-ink-muted">{t('note')}</p>
    </div>
  );
}
