import { pickHashtag } from './description';
import { STUDIO } from './selectors';

/** One row of TikTok's hashtag suggestions: its topic ("#gym") and the row to click. */
export interface HashtagSuggestion {
  topic: string;
  item: HTMLElement;
}

/** The suggestion popover, searched in the whole document (it hangs under <body>). */
export function hashtagList(): HTMLElement | null {
  return document.querySelector<HTMLElement>(STUDIO.hashtagList);
}

/** The listed topics, without the post counts. */
export function hashtagSuggestions(): HashtagSuggestion[] {
  const list = hashtagList();
  if (!list) return [];
  return Array.from(list.querySelectorAll<HTMLElement>(STUDIO.hashtagItem))
    .map((item) => ({ item, topic: (item.querySelector(STUDIO.hashtagTopic)?.textContent ?? '').trim() }))
    .filter((s) => s.topic.startsWith('#'));
}

/**
 * The row to click for the typed hashtag (pickHashtag: exact, else the same word + ≤ 2 letters),
 * or null. Never the row TikTok marked focused/aria-selected unless it is that hashtag.
 */
export function suggestionToChoose(wanted: string): HTMLElement | null {
  const suggestions = hashtagSuggestions();
  const topic = pickHashtag(wanted, suggestions.map((s) => s.topic));
  return topic === null ? null : (suggestions.find((s) => s.topic === topic)?.item ?? null);
}
