'use client';

import { AvatarPicker } from '@ellie/mod-avatars/ui';
import { PostStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the post Studio opened on the chat template (WhatsApp-style chat, then the product). */
export default function ChatPage() {
  return (
    <PostStudio
      initialTemplate="whatsapp"
      renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />}
      renderAvatarPicker={(value, onChange) => <AvatarPicker value={value} onChange={onChange} />}
    />
  );
}
