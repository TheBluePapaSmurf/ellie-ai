import type { ChatItem, ChatLayer, FocusBox, OverlayApplier, PostSlideContent, PostTextLayout } from '@ellie/mod-editor/contracts';
import { CHAT_UI_WORDS, chatPhotoMessage, type PostOverlay } from '@ellie/mod-prompt-engine/contracts';
import type { PostOverlayApplier, PostSlideRenderer } from '../contracts';

/** Draws a chat layer as a PNG, with the shared photo if any (the editor's server renderer, composed in by the worker). */
export type ChatScreenDrawer = (layer: ChatLayer, width: number, height: number, photo?: Buffer) => Promise<Buffer>;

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
    const layer = chatLayer(input.overlay, Boolean(input.photo));
    return { mimeType: 'image/png', data: await this.drawChat(layer, input.width, input.height, input.photo) };
  }

  async applyPostOverlay(input: Parameters<PostOverlayApplier['applyPostOverlay']>[0]): ReturnType<PostOverlayApplier['applyPostOverlay']> {
    const { overlay } = input;
    if (overlay.layout === 'chat') return null;
    return this.overlay.applyPostOverlay({
      userId: input.userId,
      assetId: input.assetId,
      aspectRatio: input.aspectRatio,
      content: postSlideContent(overlay, input.focus),
      ...(input.palette ? { palette: input.palette } : {}),
    });
  }
}

/** The editor's content for an image slide's copy (also used by `pnpm posts:overlap` to lay out stored slides again). */
export function postSlideContent(overlay: PostOverlay, focus?: readonly FocusBox[]): PostSlideContent {
  return {
    layout: overlay.layout as PostTextLayout,
    texts: overlay.texts,
    ...(overlay.icons?.length ? { icons: overlay.icons } : {}),
    ...(overlay.cta ? { cta: overlay.cta } : {}),
    swipeArrow: overlay.swipeArrow,
    ...(overlay.offer ? { offer: overlay.offer } : {}),
    ...(overlay.spot ? { spot: overlay.spot } : {}),
    ...(focus?.length ? { focus: [...focus] } : {}),
  };
}

/**
 * The editor's chat layer for a chat slide (contact, theme, clock and battery were seeded by the
 * engine). With `withPhoto`, the photo attachment is a shared photo (the image model made it);
 * without, or for any further attachment, a card with the description as title.
 */
export function chatLayer(overlay: PostOverlay, withPhoto = false): ChatLayer {
  const chat = overlay.chat;
  if (!chat || chat.messages.length < 2) throw new Error('A chat slide needs at least two messages');
  const name = chat.contactName.slice(0, 20);
  const photo = withPhoto ? chatPhotoMessage(chat.messages) : null;
  const messages: ChatItem[] = chat.messages.slice(0, 6).map((m): ChatItem => {
    if (m === photo) return { from: m.from, kind: 'photo' };
    if (m.attachment) return { from: m.from, kind: 'attachment', title: m.text.slice(0, 40), value: ATTACHMENT[overlay.language] ?? 'Photo' };
    return { from: m.from, text: m.text.slice(0, 110) };
  });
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
