import type { Metadata } from 'next';
import { TemplateLibrary } from '@ellie/mod-templates/ui';

export const metadata: Metadata = { title: 'My templates' };

export default function TemplatesPage() {
  return <TemplateLibrary />;
}
