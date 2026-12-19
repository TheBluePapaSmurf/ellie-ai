import type { Metadata } from 'next';
import { TemplateEditorPage } from '../template-editor-page';

export const metadata: Metadata = { title: 'New template' };

export default function NewTemplatePage() {
  return <TemplateEditorPage />;
}
