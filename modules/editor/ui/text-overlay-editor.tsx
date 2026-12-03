'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlignCenter, AlignLeft, AlignRight, ArrowLeft, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { PROMPT_LIBRARY_API, SafeAreaData, TypographyData, type PromptLibraryDto } from '@ellie/mod-prompt-library/contracts';
import { ApiError, Button, FormError, apiFetch, cn } from '@ellie/ui';
import { EDITOR_API, TEXT_LAYOUT, type EditDocument, type EditDto, type TextLayer } from '../contracts';

const FONT_VAR: Record<TextLayer['font'], string> = {
  display: 'var(--font-bricolage), sans-serif',
  sans: 'var(--font-instrument), sans-serif',
};
const RATIOS: [string, number][] = [
  ['9:16', 9 / 16],
  ['3:4', 3 / 4],
  ['4:5', 4 / 5],
  ['1:1', 1],
  ['16:9', 16 / 9],
];

const closestRatio = (w: number, h: number) =>
  RATIOS.reduce((best, r) => (Math.abs(r[1] - w / h) < Math.abs(best[1] - w / h) ? r : best))[0];

/** Text overlay editor. Positions are fractions of the image; the server renders the same layout. */
export function TextOverlayEditor({ assetId }: { assetId: string }) {
  const t = useTranslations('editor');
  const queryClient = useQueryClient();
  const edit = useQuery({ queryKey: ['editor', assetId], queryFn: () => apiFetch<EditDto>(`${EDITOR_API}/${assetId}`) });
  const library = useQuery({ queryKey: ['prompt-library'], queryFn: () => apiFetch<PromptLibraryDto>(PROMPT_LIBRARY_API), staleTime: 600_000 });
  const [layers, setLayers] = useState<TextLayer[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; message?: string } | null>(null);

  useEffect(() => {
    if (edit.data) setLayers(edit.data.document.layers);
  }, [edit.data]);

  const save = useMutation({
    mutationFn: (document: EditDocument) => apiFetch<EditDto>(`${EDITOR_API}/${assetId}`, { method: 'PUT', json: { document } }),
    onSuccess: (data) => {
      queryClient.setQueryData(['editor', assetId], data);
      void queryClient.invalidateQueries({ queryKey: ['media'] });
      setStatus({ kind: 'saved' });
    },
    onError: (error) => setStatus({ kind: 'error', message: error instanceof ApiError ? error.message : String(error) }),
  });

  const typography = useMemo(
    () =>
      (library.data?.typography ?? []).flatMap((p) => {
        const data = TypographyData.safeParse(p.data);
        return data.success ? [data.data] : [];
      }),
    [library.data],
  );
  const safeArea = useMemo(() => {
    if (!edit.data) return null;
    const ratio = closestRatio(edit.data.width, edit.data.height);
    const areas = (library.data?.['safe-areas'] ?? []).flatMap((p) => {
      const data = SafeAreaData.safeParse(p.data);
      return data.success ? [data.data] : [];
    });
    return areas.find((a) => a.platform === 'tiktok' && a.aspectRatio === ratio) ?? null;
  }, [edit.data, library.data]);

  const selected = layers.find((l) => l.id === selectedId) ?? null;
  const update = (id: string, patch: Partial<TextLayer>) => {
    setStatus(null);
    setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  function addLayer(role: TextLayer['role']) {
    const style = typography.find((s) => s.role === role)?.overlay;
    const area = safeArea?.safeArea ?? { x: 0.06, y: 0.08, w: 0.88, h: 0.8 };
    const layer: TextLayer = {
      id: `${role}-${Date.now().toString(36)}`,
      text: t(`defaults.${role}`),
      role,
      x: area.x + area.w / 2,
      y: area.y + area.h * (role === 'cta' ? 0.9 : role === 'price' ? 0.42 : 0.16),
      width: Math.min(0.9, area.w * 0.95),
      font: style?.fontFamily === 'Bricolage Grotesque' ? 'display' : role === 'headline' || role === 'custom' ? 'display' : 'sans',
      weight: (style?.fontWeight as TextLayer['weight'] | undefined) ?? 700,
      size: style?.sizeRatio ?? 0.05,
      color: style?.color ?? '#FFFFFF',
      background: style?.background ?? null,
      align: 'center',
    };
    setLayers((prev) => [...prev, layer]);
    setSelectedId(layer.id);
    setStatus(null);
  }

  if (!edit.data) return <p className="text-ink-muted">…</p>;
  const { width, height, baseImageUrl } = edit.data;

  return (
    <div className="flex flex-col gap-8">
      <Link href="/media" className="inline-flex items-center gap-1.5 self-start text-sm text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" />
        {t('back')}
      </Link>
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col items-center gap-3">
          <Canvas
            width={width}
            height={height}
            imageUrl={baseImageUrl}
            layers={layers}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMove={(id, x, y) => update(id, { x, y })}
            safeArea={showSafeArea ? safeArea : null}
          />
          <p className="text-xs text-ink-muted">{t('nudgeHint')}</p>
        </div>

        <aside className="flex flex-col gap-6">
          <header className="flex flex-col gap-2">
            <h1 className="font-display text-[2.25rem] leading-[1.05] font-semibold tracking-[-0.02em]">{t('title')}</h1>
            <p className="text-sm text-ink-muted">{t('intro')}</p>
          </header>

          {safeArea ? (
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" checked={showSafeArea} onChange={(e) => setShowSafeArea(e.target.checked)} className="mt-0.5 size-4 accent-cyc" />
              <span>
                <span className="font-medium">{t('safeArea')}</span>
                <span className="block text-ink-muted">{t('safeAreaHint')}</span>
              </span>
            </label>
          ) : null}

          <section className="flex flex-col gap-3">
            <h2 className="font-display text-lg font-semibold">{t('layers')}</h2>
            <div className="flex flex-wrap gap-2">
              {(['headline', 'price', 'cta', 'custom'] as const).map((role) => (
                <Button key={role} variant="secondary" size="sm" onClick={() => addLayer(role)} disabled={layers.length >= 8}>
                  + {t(`add.${role}`)}
                </Button>
              ))}
            </div>
            {layers.length === 0 ? <p className="text-sm text-ink-muted">{t('noLayers')}</p> : null}
            <ul className="flex flex-col gap-1">
              {layers.map((layer) => (
                <li key={layer.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(layer.id)}
                    className={cn(
                      'w-full truncate rounded-[var(--radius-control)] px-3 py-2 text-left text-sm',
                      layer.id === selectedId ? 'bg-cyc-soft font-medium' : 'hover:bg-backdrop',
                    )}
                  >
                    {layer.text}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {selected ? <LayerControls layer={selected} onChange={(patch) => update(selected.id, patch)} onRemove={() => {
            setLayers((prev) => prev.filter((l) => l.id !== selected.id));
            setSelectedId(null);
          }} /> : null}

          <div className="flex flex-col gap-3 border-t border-line pt-5">
            {status?.kind === 'error' ? <FormError message={status.message} /> : null}
            {status?.kind === 'saved' ? (
              <p role="status" className="text-sm text-cyc">
                {t('saved')}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg" disabled={save.isPending} onClick={() => save.mutate({ version: 1, layers })}>
                {save.isPending ? t('saving') : t('save')}
              </Button>
              {edit.data.edited ? (
                <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ version: 1, layers: [] })}>
                  {t('revert')}
                </Button>
              ) : null}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Canvas(props: {
  width: number;
  height: number;
  imageUrl: string;
  layers: TextLayer[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void;
  safeArea: SafeAreaData | null;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const toFraction = (e: PointerEvent) => {
    const rect = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  };
  const clamp = (v: number) => Math.min(1, Math.max(0, v));

  const onKeyDown = (e: KeyboardEvent) => {
    const layer = props.layers.find((l) => l.id === props.selectedId);
    if (!layer) return;
    const step = e.shiftKey ? 0.02 : 0.005;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    props.onMove(layer.id, clamp(layer.x + move[0]), clamp(layer.y + move[1]));
  };

  return (
    <div
      ref={frame}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => e.target === frame.current && props.onSelect(null)}
      className="relative w-full max-w-[min(100%,calc(78dvh*var(--ratio)))] touch-none overflow-hidden rounded-[var(--radius-panel)] bg-backdrop ring-1 ring-line select-none"
      style={{ aspectRatio: `${props.width} / ${props.height}`, containerType: 'size', ['--ratio' as string]: props.width / props.height } as CSSProperties}
    >
      <img src={props.imageUrl} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-cover" />

      {props.safeArea
        ? props.safeArea.unsafeZones.map((zone) => (
            <div
              key={zone.name}
              aria-hidden
              className="pointer-events-none absolute border border-dashed border-softbox bg-softbox/15"
              style={{ left: `${zone.x * 100}%`, top: `${zone.y * 100}%`, width: `${zone.w * 100}%`, height: `${zone.h * 100}%` }}
            />
          ))
        : null}

      {props.layers.map((layer) => (
        <div
          key={layer.id}
          role="button"
          aria-label={layer.text}
          aria-pressed={layer.id === props.selectedId}
          onPointerDown={(e) => {
            e.stopPropagation();
            props.onSelect(layer.id);
            const p = toFraction(e);
            drag.current = { id: layer.id, dx: p.x - layer.x, dy: p.y - layer.y };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (drag.current?.id !== layer.id) return;
            const p = toFraction(e);
            props.onMove(layer.id, clamp(p.x - drag.current.dx), clamp(p.y - drag.current.dy));
          }}
          onPointerUp={() => (drag.current = null)}
          className={cn('absolute cursor-move', layer.id === props.selectedId && 'outline-2 outline-offset-4 outline-cyc outline-dashed')}
          style={layerStyle(layer)}
        >
          {layer.text}
        </div>
      ))}
    </div>
  );
}

/** Mirrors the server renderer: font size in % of image height (cqh), em-based padding. */
function layerStyle(layer: TextLayer): CSSProperties {
  return {
    left: `${layer.x * 100}%`,
    top: `${layer.y * 100}%`,
    transform: 'translate(-50%, -50%)',
    maxWidth: `${layer.width * 100}%`,
    width: 'max-content',
    fontFamily: FONT_VAR[layer.font],
    fontWeight: layer.weight,
    fontSize: `${layer.size * 100}cqh`,
    lineHeight: TEXT_LAYOUT.lineHeight,
    color: layer.color,
    background: layer.background ?? 'transparent',
    padding: layer.background ? `${TEXT_LAYOUT.padY}em ${TEXT_LAYOUT.padX}em` : 0,
    borderRadius: `${TEXT_LAYOUT.radius}em`,
    textAlign: layer.align,
    whiteSpace: 'pre-wrap',
    textDecoration: layer.strike ? 'line-through' : 'none',
    textDecorationThickness: `${TEXT_LAYOUT.strike}em`,
    textShadow: layer.background ? 'none' : '0 0.04em 0.25em rgba(0,0,0,0.35)',
  };
}

function LayerControls({ layer, onChange, onRemove }: { layer: TextLayer; onChange: (patch: Partial<TextLayer>) => void; onRemove: () => void }) {
  const t = useTranslations('editor.fields');
  const te = useTranslations('editor');
  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-panel)] bg-surface p-4 ring-1 ring-line">
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">{t('text')}</span>
        <textarea
          value={layer.text}
          maxLength={120}
          rows={2}
          onChange={(e) => onChange({ text: e.target.value })}
          className="rounded-[var(--radius-control)] px-3 py-2 ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={t('font')} value={layer.font} onChange={(v) => onChange({ font: v as TextLayer['font'] })} options={[['display', t('fonts.display')], ['sans', t('fonts.sans')]]} />
        <SelectField
          label={t('weight')}
          value={String(layer.weight)}
          onChange={(v) => onChange({ weight: Number(v) as TextLayer['weight'] })}
          options={[400, 500, 600, 700, 800].map((w) => [String(w), String(w)])}
        />
      </div>
      <Range label={t('size')} min={0.02} max={0.15} step={0.0025} value={layer.size} onChange={(size) => onChange({ size })} />
      <Range label={t('width')} min={0.2} max={1} step={0.01} value={layer.width} onChange={(width) => onChange({ width })} />
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label className="flex items-center justify-between gap-2">
          <span className="font-medium">{t('color')}</span>
          <input type="color" value={layer.color} onChange={(e) => onChange({ color: e.target.value.toUpperCase() })} className="h-9 w-12 cursor-pointer" />
        </label>
        <label className="flex items-center justify-between gap-2">
          <span className="font-medium">{t('background')}</span>
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label={t('noBackground')}
              checked={layer.background !== null}
              onChange={(e) => onChange({ background: e.target.checked ? '#0F766E' : null })}
              className="size-4 accent-cyc"
            />
            {layer.background ? (
              <input type="color" value={layer.background} onChange={(e) => onChange({ background: e.target.value.toUpperCase() })} className="h-9 w-12 cursor-pointer" />
            ) : null}
          </span>
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div role="group" aria-label={t('align')} className="flex gap-1">
          {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([value, Icon]) => (
            <button
              key={value}
              type="button"
              aria-label={t(`alignOptions.${value}`)}
              aria-pressed={layer.align === value}
              onClick={() => onChange({ align: value })}
              className={cn('grid size-9 place-items-center rounded-md', layer.align === value ? 'bg-ink text-white' : 'hover:bg-backdrop')}
            >
              <Icon aria-hidden className="size-4" />
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={onRemove}>
          <Trash2 aria-hidden className="size-4" />
          {te('removeLayer')}
        </Button>
      </div>
    </section>
  );
}

function SelectField(props: { label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] | [string, string][] }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)} className="h-10 rounded-[var(--radius-control)] bg-surface px-2 ring-1 ring-line ring-inset">
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Range(props: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{props.label}</span>
      <input type="range" min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} className="accent-cyc" />
    </label>
  );
}
