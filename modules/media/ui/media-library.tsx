'use client';

import { useQuery } from '@tanstack/react-query';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Check, Download, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PRODUCTS_API, type ProductPageDto } from '@ellie/mod-products/contracts';
import { TEMPLATES_API, type TemplateDto } from '@ellie/mod-templates/contracts';
import { Button, apiFetch, cn } from '@ellie/ui';
import type { MediaAssetDto } from '../contracts';
import { MediaDetail } from './media-detail';
import { useCreateExport, useExport, useMediaList, type MediaFilters } from './use-media';

const GAP = 12;

function columnsFor(width: number): number {
  if (width >= 1024) return 5;
  if (width >= 720) return 4;
  if (width >= 460) return 3;
  return 2;
}

/**
 * Media library: a virtualised grid (only visible rows are in the DOM), infinite cursor paging,
 * 512px WebP thumbnails, filters, a detail panel and multi-select zip downloads.
 */
export function MediaLibrary() {
  const t = useTranslations('media.library');
  const [filters, setFilters] = useState<MediaFilters>({ period: 'all' });
  const list = useMediaList(filters);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex max-w-xl flex-col gap-2">
          <h1 className="font-display text-[clamp(2rem,4vw,3rem)] leading-[1.05] font-semibold tracking-[-0.025em]">{t('title')}</h1>
          <p className="text-ink-muted">{t('intro')}</p>
        </div>
        {items.length > 0 ? (
          <Button
            variant={selecting ? 'primary' : 'secondary'}
            onClick={() => {
              setSelecting((s) => !s);
              setSelected(new Set());
            }}
          >
            {selecting ? t('done') : t('select')}
          </Button>
        ) : null}
      </header>

      <Filters filters={filters} onChange={setFilters} />

      {list.isPending ? <Loader2 aria-label="Loading" className="size-5 animate-spin text-cyc" /> : null}
      {list.isError ? <p role="alert" className="text-danger">{t('error')}</p> : null}
      {list.isSuccess && items.length === 0 ? <Empty filtered={Boolean(filters.productId || filters.templateId || filters.period !== 'all')} /> : null}

      {items.length > 0 ? (
        <VirtualGrid
          items={items}
          hasMore={Boolean(list.hasNextPage)}
          loadMore={() => {
            if (!list.isFetchingNextPage) void list.fetchNextPage();
          }}
          renderItem={(item) => (
            <Tile
              item={item}
              selecting={selecting}
              selected={selected.has(item.id)}
              onOpen={() => (selecting ? toggle(item.id) : setOpenId(item.id))}
            />
          )}
        />
      ) : null}

      {selecting && selected.size > 0 ? <SelectionBar ids={[...selected]} /> : null}
      <MediaDetail assetId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function VirtualGrid({
  items,
  hasMore,
  loadMore,
  renderItem,
}: {
  items: MediaAssetDto[];
  hasMore: boolean;
  loadMore: () => void;
  renderItem: (item: MediaAssetDto) => React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    setOffset(el.getBoundingClientRect().top + window.scrollY);
    return () => observer.disconnect();
  }, []);

  const columns = columnsFor(width);
  const tileWidth = (width - GAP * (columns - 1)) / columns;
  const rowHeight = (tileWidth * 16) / 9 + GAP;
  const rows = Math.ceil(items.length / columns);

  const virtualizer = useWindowVirtualizer({ count: rows, estimateSize: () => rowHeight, overscan: 3, scrollMargin: offset });
  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer]);

  const virtualRows = virtualizer.getVirtualItems();
  const lastRow = virtualRows.at(-1)?.index ?? 0;
  useEffect(() => {
    if (hasMore && lastRow >= rows - 2) loadMore();
  }, [hasMore, lastRow, rows, loadMore]);

  return (
    <div ref={ref} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualRows.map((row) => (
        <div
          key={row.key}
          className="absolute inset-x-0 grid"
          style={{
            top: row.start - offset,
            height: rowHeight - GAP,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gap: GAP,
          }}
        >
          {items.slice(row.index * columns, row.index * columns + columns).map((item) => (
            <div key={item.id}>{renderItem(item)}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Tile({ item, selecting, selected, onOpen }: { item: MediaAssetDto; selecting: boolean; selected: boolean; onOpen: () => void }) {
  const t = useTranslations('media.library');
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={selecting ? selected : undefined}
      className={cn(
        'group relative block size-full overflow-hidden rounded-[var(--radius-control)] bg-surface ring-1 ring-line',
        selected && 'ring-3 ring-cyc',
      )}
    >
      <img src={item.thumbUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover transition-opacity group-hover:opacity-90" />
      {item.edited ? (
        <span className="absolute bottom-2 left-2 rounded-full bg-surface/95 px-2 py-0.5 text-xs font-medium">{t('edited')}</span>
      ) : null}
      {selecting ? (
        <span
          aria-hidden
          className={cn(
            'absolute top-2 right-2 grid size-6 place-items-center rounded-full ring-2 ring-white',
            selected ? 'bg-cyc text-white' : 'bg-ink/30',
          )}
        >
          {selected ? <Check className="size-4" /> : null}
        </span>
      ) : null}
    </button>
  );
}

function Filters({ filters, onChange }: { filters: MediaFilters; onChange: (f: MediaFilters) => void }) {
  const t = useTranslations('media.library.filters');
  const products = useQuery({ queryKey: ['products', 'filter-options'], queryFn: () => apiFetch<ProductPageDto>(`${PRODUCTS_API}?limit=100`) });
  const templates = useQuery({ queryKey: ['templates'], queryFn: () => apiFetch<TemplateDto[]>(TEMPLATES_API), staleTime: 600_000 });
  return (
    <div className="flex flex-wrap gap-3">
      <FilterSelect label={t('product')} value={filters.productId ?? ''} onChange={(v) => onChange({ ...filters, productId: v || undefined })}>
        <option value="">{t('allProducts')}</option>
        {products.data?.items.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label={t('template')} value={filters.templateId ?? ''} onChange={(v) => onChange({ ...filters, templateId: v || undefined })}>
        <option value="">{t('allTemplates')}</option>
        {templates.data?.map((tpl) => (
          <option key={tpl.id} value={tpl.id}>
            {tpl.name}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect label={t('period')} value={filters.period} onChange={(v) => onChange({ ...filters, period: v as MediaFilters['period'] })}>
        {(['all', '30d', '7d'] as const).map((p) => (
          <option key={p} value={p}>
            {t(`periods.${p}`)}
          </option>
        ))}
      </FilterSelect>
    </div>
  );
}

function FilterSelect(props: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-ink-muted">{props.label}</span>
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="h-9 rounded-full bg-surface px-3 ring-1 ring-line ring-inset focus:ring-2 focus:ring-cyc focus:outline-none"
      >
        {props.children}
      </select>
    </label>
  );
}

function SelectionBar({ ids }: { ids: string[] }) {
  const t = useTranslations('media.library');
  const create = useCreateExport();
  const [exportId, setExportId] = useState<string | null>(null);
  const job = useExport(exportId);
  useEffect(() => setExportId(null), [ids.length]);

  return (
    <div className="fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
      <div role="status" className="flex items-center gap-4 rounded-full bg-ink py-2 pr-2 pl-5 text-sm text-white shadow-lg">
        <span className="tabular-nums">{t('selected', { count: ids.length })}</span>
        {job.data?.status === 'ready' && job.data.downloadUrl ? (
          <Button asChild size="sm" className="rounded-full">
            <a href={job.data.downloadUrl}>
              <Download aria-hidden className="size-4" />
              {t('exportDownload')}
            </a>
          </Button>
        ) : job.data?.status === 'failed' ? (
          <span className="text-softbox">{t('exportFailed')}</span>
        ) : exportId ? (
          <span className="flex items-center gap-2 pr-3">
            <Loader2 aria-hidden className="size-4 animate-spin" />
            {t('preparing')}
          </span>
        ) : (
          <Button size="sm" className="rounded-full" disabled={create.isPending} onClick={async () => setExportId((await create.mutateAsync(ids)).id)}>
            <Download aria-hidden className="size-4" />
            {t('downloadSelected')}
          </Button>
        )}
      </div>
    </div>
  );
}

function Empty({ filtered }: { filtered: boolean }) {
  const t = useTranslations('media.library');
  if (filtered) return <p className="text-ink-muted">{t('emptyFiltered')}</p>;
  return (
    <div className="flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-dashed border-ink-muted/40 p-10">
      <h2 className="font-display text-xl font-semibold">{t('emptyTitle')}</h2>
      <p className="max-w-md text-ink-muted">{t('emptyBody')}</p>
      <Button asChild className="mt-2">
        <Link href="/studio/image">{t('openStudio')}</Link>
      </Button>
    </div>
  );
}
