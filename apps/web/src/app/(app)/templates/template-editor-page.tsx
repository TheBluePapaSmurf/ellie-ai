'use client';

import { ProductMultiSelect } from '@ellie/mod-products/ui';
import { TemplateEditor } from '@ellie/mod-templates/ui';

/** Composition: the template editor with the products module's multi-select plugged in. */
export function TemplateEditorPage({ templateId }: { templateId?: string }) {
  return (
    <TemplateEditor
      templateId={templateId}
      renderProductSelect={(label, value, onChange, max) => <ProductMultiSelect label={label} value={value} onChange={onChange} max={max} />}
    />
  );
}
