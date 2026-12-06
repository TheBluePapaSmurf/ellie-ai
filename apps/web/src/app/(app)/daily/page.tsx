'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { DailyPage } from '@ellie/mod-daily/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: Daily Drops with the product and avatar pickers plugged in. */
export default function DailyDropsPage() {
  return (
    <DailyPage
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
