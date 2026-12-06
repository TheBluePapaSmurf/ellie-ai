'use client';

import { ChatStudio } from '@ellie/mod-generation/ui';
import { ProductPicker } from '@ellie/mod-products/ui';

/** Composition: the WhatsApp chat Studio with the products picker plugged in. */
export default function ChatPage() {
  return <ChatStudio renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} />} />;
}
