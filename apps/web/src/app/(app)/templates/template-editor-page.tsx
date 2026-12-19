'use client';

import { TemplateTestPanel } from '@ellie/mod-generation/ui';
import { ProductMultiSelect, ProductPicker } from '@ellie/mod-products/ui';
import { TemplateEditor } from '@ellie/mod-templates/ui';

/** Composition: the template editor with the products module's pickers and the generation module's test run. */
export function TemplateEditorPage({ templateId }: { templateId?: string }) {
  return (
    <TemplateEditor
      templateId={templateId}
      renderProductSelect={(label, value, onChange, max) => <ProductMultiSelect label={label} value={value} onChange={onChange} max={max} />}
      renderTest={(slot) => (
        <TemplateTestPanel
          templateId={slot.templateId}
          format={slot.format}
          slides={slot.slides}
          aspectRatio={slot.aspectRatio}
          prepare={slot.prepare}
          renderProductPicker={(value, onChange) => <ProductPicker value={value} onChange={onChange} onClear={() => onChange(null)} />}
        />
      )}
    />
  );
}
