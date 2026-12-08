import { describe, expect, it } from 'vitest';
import { ChatLayer, type OverlayApplier } from '@ellie/mod-editor/contracts';
import type { PostOverlay } from '@ellie/mod-prompt-engine/contracts';
import { EditorPostSlides, chatLayer } from '../server/post-slides';

const chat: PostOverlay = {
  templateId: 'whatsapp',
  layout: 'chat',
  texts: [],
  swipeArrow: false,
  language: 'nl',
  chat: {
    contactName: 'Sanne',
    theme: 'dark',
    time: '21:14',
    battery: 37,
    messages: [
      { from: 'a', text: 'Waarom ziet jouw huid er zo goed uit?', attachment: false },
      { from: 'b', text: 'Mijn kapotte peeling van vorig jaar', attachment: true },
      { from: 'b', text: 'Kijk in mijn winkelmandje 😂', attachment: false },
    ],
  },
};

describe('post slides through the editor', () => {
  it('turns a chat slide into a valid editor chat layer', () => {
    const layer = chatLayer(chat);
    expect(() => ChatLayer.parse(layer)).not.toThrow();
    expect(layer).toMatchObject({ theme: 'dark', contactName: 'Sanne', avatarInitials: 'S', time: '21:14', battery: 37, words: { today: 'Vandaag' } });
    expect(layer.messages[1]).toEqual({ from: 'b', kind: 'attachment', title: 'Mijn kapotte peeling van vorig jaar', value: 'Foto' });
  });

  it('draws the chat as a PNG and sends image slides to the editor with their focus', async () => {
    const calls: unknown[] = [];
    const editor = { applyPostOverlay: async (input: unknown) => void calls.push(input) } as unknown as OverlayApplier;
    const slides = new EditorPostSlides(editor, async (layer, w, h, photo) => Buffer.from(`${layer.contactName}:${w}x${h}:${layer.messages.map((m) => m.kind ?? 'text').join(',')}:${photo ? 'photo' : '-'}`));
    expect(await slides.renderChat({ overlay: chat, width: 1080, height: 1920 })).toEqual({ mimeType: 'image/png', data: Buffer.from('Sanne:1080x1920:text,attachment,text:-') });
    // With the generated photo, the attachment becomes a shared photo in the chat.
    expect(String((await slides.renderChat({ overlay: chat, width: 1080, height: 1920, photo: Buffer.from('jpg') })).data)).toBe('Sanne:1080x1920:text,photo,text:photo');

    const focus = [{ label: 'head', x: 0.3, y: 0.2, w: 0.3, h: 0.2 }];
    await slides.applyPostOverlay({
      userId: 'u',
      assetId: 'a',
      aspectRatio: '9:16',
      overlay: { templateId: 'meme', layout: 'top-outline', texts: ['Niemand:', 'ik'], cta: 'Haal hem nu', swipeArrow: true, language: 'nl' },
      focus,
    });
    await slides.applyPostOverlay({ userId: 'u', assetId: 'b', aspectRatio: '9:16', overlay: chat });
    expect(calls).toEqual([
      { userId: 'u', assetId: 'a', aspectRatio: '9:16', content: { layout: 'top-outline', texts: ['Niemand:', 'ik'], cta: 'Haal hem nu', swipeArrow: true, focus } },
    ]);
  });
});
