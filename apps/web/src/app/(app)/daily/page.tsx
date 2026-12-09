'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { DailyPage } from '@ellie/mod-daily/ui';
import { DealEditor } from '@ellie/mod-generation/ui';
import { DropScheduleSummary, ScheduledPostStatus } from '@ellie/mod-post-scheduler/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: Daily Drops with the product and avatar pickers, the Studio's deal editor and the TikTok scheduling status plugged in. */
export default function DailyDropsPage() {
  return (
    <DailyPage
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} onClear={() => onChange(null)} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
      renderDealEditor={(productId, language, onChange) => <DealEditor productId={productId} language={language} onChange={onChange} />}
      renderEntryStatus={(entryId) => <ScheduledPostStatus entryId={entryId} />}
      renderDropStatus={(run) => <DropScheduleSummary run={run} />}
    />
  );
}
