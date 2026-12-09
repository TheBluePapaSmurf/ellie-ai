'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { ADMIN_MODELS_API, type AdminModelDto, type ModelCosts, type TokenRates, type UpdateModelInput } from '@ellie/mod-models/contracts';
import { ApiError, Button, FormError, apiFetch } from '@ellie/ui';

/** Model Registry editor: one card per model, saved independently. */
export function AdminModels() {
  const t = useTranslations('admin.models');
  const models = useQuery({ queryKey: ['admin', 'models'], queryFn: () => apiFetch<AdminModelDto[]>(ADMIN_MODELS_API) });
  return (
    <div className="flex flex-col gap-6">
      <p className="text-ink-muted">{t('intro')}</p>
      {models.data?.map((model) => <ModelCard key={model.key} model={model} />)}
    </div>
  );
}

function ModelCard({ model }: { model: AdminModelDto }) {
  const t = useTranslations('admin.models');
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(model);
  const [status, setStatus] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: UpdateModelInput) => apiFetch<AdminModelDto>(`${ADMIN_MODELS_API}/${model.key}`, { method: 'PATCH', json: input }),
    onSuccess: (updated) => {
      setDraft(updated);
      setStatus(t('saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'models'] });
      void queryClient.invalidateQueries({ queryKey: ['models'] });
    },
    onError: (e) => setStatus(e instanceof ApiError ? e.message : String(e)),
  });

  const num = (label: string, value: number, onChange: (v: number) => void, step = 1) => (
    <label key={label} className="flex flex-col gap-1 text-sm">
      <span className="text-ink-muted">{label}</span>
      <input type="number" step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset tabular-nums" />
    </label>
  );

  return (
    <article className="flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-5 ring-1 ring-line">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">{model.displayName}</h2>
          <p className="text-xs text-ink-muted">
            {model.provider} · {model.providerModelId}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.badge === 'best-results'}
              onChange={(e) => setDraft({ ...draft, badge: e.target.checked ? 'best-results' : null })}
              className="size-4 accent-cyc"
            />
            {t('bestResults')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} className="size-4 accent-cyc" />
            {t('enabled')}
          </label>
        </div>
      </header>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-ink-muted">{t('name')}</span>
          <input value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} className="h-10 rounded-[var(--radius-control)] px-3 ring-1 ring-line ring-inset" />
        </label>
        {draft.qualityOptions.map((q, i) =>
          num(t('credits', { quality: q.label }), q.creditCost, (v) =>
            setDraft({ ...draft, qualityOptions: draft.qualityOptions.map((o, j) => (j === i ? { ...o, creditCost: v } : o)) }),
          ),
        )}
        {num(t('rpm'), draft.rateLimitRpm, (v) => setDraft({ ...draft, rateLimitRpm: v }))}
        {num(t('concurrency'), draft.maxConcurrency, (v) => setDraft({ ...draft, maxConcurrency: v }))}
        {num(t('timeout'), Math.round(draft.timeoutMs / 1000), (v) => setDraft({ ...draft, timeoutMs: v * 1000 }))}
      </div>
      <CostsEditor costs={draft.costs} onChange={(costs) => setDraft({ ...draft, costs })} num={num} />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate({
              displayName: draft.displayName,
              enabled: draft.enabled,
              badge: draft.badge,
              qualityOptions: draft.qualityOptions,
              rateLimitRpm: draft.rateLimitRpm,
              maxConcurrency: draft.maxConcurrency,
              timeoutMs: draft.timeoutMs,
              costs: draft.costs,
            })
          }
        >
          {t('save')}
        </Button>
        {status === t('saved') ? <span role="status" className="text-sm text-cyc">{status}</span> : <FormError message={status} />}
      </div>
    </article>
  );
}

const NO_RATES: TokenRates = { textInput: 0, imageInput: 0, audioInput: 0, output: 0 };
const RATE_FIELDS = ['textInput', 'imageInput', 'audioInput', 'output'] as const;

/** Token prices (USD per 1M) for direct and batch calls, and the typical call used as an estimate. */
function CostsEditor({
  costs,
  onChange,
  num,
}: {
  costs: ModelCosts | null;
  onChange: (costs: ModelCosts | null) => void;
  num: (label: string, value: number, onChange: (v: number) => void, step?: number) => ReactNode;
}) {
  const t = useTranslations('admin.models');
  if (!costs) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-danger">{t('costs.missing')}</span>
        <Button size="sm" variant="secondary" onClick={() => onChange({ direct: NO_RATES, batch: null, typical: { inputTokens: 1000, outputTokens: 250 } })}>
          {t('costs.add')}
        </Button>
      </div>
    );
  }
  const rates = (list: 'direct' | 'batch', value: TokenRates) =>
    RATE_FIELDS.map((field) => num(`${t(`costs.${list}`)} · ${t(`costs.${field}`)}`, value[field], (v) => onChange({ ...costs, [list]: { ...value, [field]: v } }), 0.01));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">{t('costs.title')}</legend>
      <div className="grid gap-3 sm:grid-cols-4">{rates('direct', costs.direct)}</div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={costs.batch !== null}
          onChange={(e) => onChange({ ...costs, batch: e.target.checked ? { ...costs.direct } : null })}
          className="size-4 accent-cyc"
        />
        {t('costs.hasBatch')}
      </label>
      {costs.batch && <div className="grid gap-3 sm:grid-cols-4">{rates('batch', costs.batch)}</div>}
      <div className="grid gap-3 sm:grid-cols-4">
        {num(t('costs.typicalInput'), costs.typical.inputTokens, (v) => onChange({ ...costs, typical: { ...costs.typical, inputTokens: Math.round(v) } }))}
        {num(t('costs.typicalOutput'), costs.typical.outputTokens, (v) => onChange({ ...costs, typical: { ...costs.typical, outputTokens: Math.round(v) } }))}
      </div>
      <p className="text-xs text-ink-muted">{t('costs.hint')}</p>
    </fieldset>
  );
}
