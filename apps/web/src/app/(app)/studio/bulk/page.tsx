'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { BulkStudio } from '@ellie/mod-generation/ui';
import { MultiProductPicker } from '@ellie/mod-products/ui';

/** Composition: the bulk Studio with the products multi-select and the avatar picker plugged in. */
export default function BulkPage() {
  return (
    <BulkStudio
      renderProductPicker={(value, onChange, limits) => <MultiProductPicker value={value} onChange={onChange} limits={limits} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
