import type { ChatItem, ChatLayer, OverlayApplier, PostTextLayout } from '@ellie/mod-editor/contracts';
import { CHAT_UI_WORDS, type PostOverlay } from '@ellie/mod-prompt-engine/contracts';
import type { PostOverlayApplier, PostSlideRenderer } from '../contracts';

/** Draws a chat layer as a PNG (the editor's server renderer, composed in by the worker). */
export type ChatScreenDrawer = (layer: ChatLayer, width: number, height: number) => Buffer;

/** What a funny attachment shows under its title, per language. */
const ATTACHMENT: Record<string, string> = { nl: 'Foto', en: 'Photo', de: 'Foto', fr: 'Photo' };
const AVATAR_COLOURS = ['#F97316', '#0EA5E9', '#8B5CF6', '#10B981', '#EC4899', '#EAB308', '#6366F1', '#14B8A6'];

/**
 * Post slides through Ellie's editor: the copy of an image slide (layout, texts, call to action,
 * arrows, offer label) and the chat screen of a chat slide, drawn by code. Maps the prompt
 * engine's post overlay onto the editor's own shapes (the editor knows nothing of posts' origin).
 */
export class EditorPostSlides implements PostSlideRenderer, PostOverlayApplier {
  constructor(
    private readonly overlay: OverlayApplier,
    private readonly drawChat: ChatScreenDrawer,
  ) {}

  async renderChat(input: Parameters<PostSlideRenderer['renderChat']>[0]): Promise<{ mimeType: string; data: Buffer }> {
    return { mimeType: 'image/png', data: this.drawChat(chatLayer(input.overlay), input.width, input.height) };
  }

  async applyPostOverlay(input: Parameters<PostOverlayApplier['applyPostOverlay']>[0]): Promise<void> {
    const { overlay } = input;
    if (overlay.layout === 'chat') return;
    await this.overlay.applyPostOverlay({
      userId: input.userId,
      assetId: input.assetId,
      aspectRatio: input.aspectRatio,
      content: {
        layout: overlay.layout as PostTextLayout,
        texts: overlay.texts,
        ...(overlay.icons?.length ? { icons: overlay.icons } : {}),
        ...(overlay.cta ? { cta: overlay.cta } : {}),
        swipeArrow: overlay.swipeArrow,
        ...(overlay.offer ? { offer: overlay.offer } : {}),
        ...(input.focus?.length ? { focus: input.focus } : {}),
      },
      ...(input.palette ? { palette: input.palette } : {}),
    });
  }
}

/** The editor's chat layer for a chat slide (contact, theme, clock and battery were seeded by the engine). */
export function chatLayer(overlay: PostOverlay): ChatLayer {
  const chat = overlay.chat;
  if (!chat || chat.messages.length < 2) throw new Error('A chat slide needs at least two messages');
  const name = chat.contactName.slice(0, 20);
  const messages: ChatItem[] = chat.messages.slice(0, 6).map((m) =>
    m.attachment
      ? { from: m.from, kind: 'attachment' as const, title: m.text.slice(0, 40), value: ATTACHMENT[overlay.language] ?? 'Photo' }
      : { from: m.from, text: m.text.slice(0, 110) },
  );
  return {
    type: 'chat',
    theme: chat.theme,
    contactName: name,
    avatarInitials: name.charAt(0).toUpperCase(),
    avatarColor: AVATAR_COLOURS[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % AVATAR_COLOURS.length]!,
    time: chat.time,
    battery: chat.battery,
    words: CHAT_UI_WORDS[overlay.language],
    messages,
  };
}
