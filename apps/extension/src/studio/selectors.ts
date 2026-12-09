/**
 * Everything the extension knows about TikTok Studio's upload page, in one place. Found on
 * tiktok.com/tiktokstudio/upload (photo posts) in December 2026. Selectors avoid visible text and
 * aria-labels where possible: TikTok translates them (a Dutch account sees "Inplannen", not
 * "Schedule"). Where only text helps, the lists hold the English and Dutch words. When TikTok
 * changes the page, fix it here; tests/studio-fixture.html holds the captured form for the tests.
 */
export const STUDIO = {
  /** The upload page's tabs ("Videos" / "Photos"); the URL already asks for the photo tab. */
  photosTab: '[role="tab"]',
  photosTabTexts: ['Photos', 'Foto’s', "Foto's"],
  fileInput: 'input[type="file"][accept*="image"]',
  /**
   * The field that ADDS photos (`multiple`). The form also has a single-photo field (no `multiple`)
   * that REPLACES a photo: a photo put there vanished again (measured 2026-12-09). Never use that one.
   */
  addPhotosInput: 'input[type="file"][accept*="image"][multiple]',
  /** Shown on TikTok's login page instead of Studio. */
  loginHints: ['/login', 'passport'],

  /**
   * VERIFY (not captured yet): where Studio shows the logged-in account's @handle and name. Only
   * used when the page data and TikTok's account endpoint give nothing (studio/account.ts).
   */
  accountHandle: '[data-e2e="profile-unique-id"], [data-e2e="user-unique-id"], [class*="uniqueId"], [class*="UniqueId"], [data-unique-id]',
  accountName: '[data-e2e="profile-nickname"], [data-e2e="user-nickname"], [class*="nickname"], [class*="Nickname"]',

  /** The post form (after the photos are uploaded). */
  form: '[data-e2e="caption_container"]',
  /**
   * One per photo. A fresh upload's `data-id` is `file_…` and STAYS that; TikTok's state lives in React
   * (`asset.status` 'success', `asset.uri` 'tos-…'), copied onto the item by page-bridge.ts as the two
   * attributes below. A restored draft's `data-id` holds the stored image ("backfill:tos-…").
   */
  photoItem: '[class*="photoItem-"]',
  uploadedMarker: 'tos-',
  photoStatusAttr: 'data-ellie-status',
  photoUriAttr: 'data-ellie-uri',
  photoStoredStatus: 'success',
  /** The photo's trash button (fixture: `deleteButton-…`, aria-label "Delete photo"). */
  photoDelete: '[class*="deleteButton-"]',
  /**
   * VERIFY: how TikTok shows a photo it couldn't store (not captured yet). Guessed from TikTok's
   * class naming, so it is ONLY used to word the reason: a photo counts as failed when it lacks the
   * stored marker after the wait, never because of this selector.
   */
  photoFailed: '[class*="error-"], [class*="Error-"], [class*="fail"], [class*="Fail"], [class*="retry"], [class*="Retry"]',
  description: '[data-e2e="caption_container"] .public-DraftEditor-content[contenteditable="true"]',

  aiContentSwitch: '[data-e2e="aigc_container"] input[role="switch"]',
  aiContentSwitchClick: '[data-e2e="aigc_container"] .Switch__content',

  addLinkButton: '[data-e2e="anchor_container"] button',
  modal: '.TUXModal',
  /** Modal buttons by role, not by text: primary = Next / Add / Confirm, secondary = Cancel. */
  modalPrimary: '.TUXButton--primary',
  modalSecondary: '.TUXButton--secondary',
  productSearch: 'input.TUXTextInputCore-input[type="text"]',
  productRow: 'tr.product-tb-row',
  productRadio: 'input[type="radio"]',
  /**
   * The link dialog's last screen ("Productnaam", captured 2026-12-09: tests/studio-name-fixture.html).
   * The product search field shares the input class: it is the name screen only when no product rows
   * are shown. A refused name: `aria-invalid="true"` on the input / `data-has-error="true"` on the
   * box, reason in `.TUXFormField-error`. "Add" stays ACTIVE for a refused name. Max 30 characters
   * (TikTok's counter; the input has no maxlength).
   */
  productNameInput: '.TUXFormField.TUXTextInput input.TUXTextInputCore-input',
  productNameBox: '.TUXInputBox',
  productNameError: '.TUXFormField-error',

  /**
   * TikTok's hashtag suggestions (captured 2026-12-09: tests/studio-hashtag-fixture.html): a popover
   * directly under <body>, outside the description. Compare `.hash-tag-topic` only (not the post
   * count) and never trust `focused` / `aria-selected`: TikTok marks other tags than the typed one.
   */
  hashtagList: '.mention-list-popover',
  hashtagItem: '.hashtag-suggestion-item',
  hashtagTopic: '.hash-tag-topic',

  /**
   * The "Sound" field (Dec 2026, photo posts): a form item without data-e2e, found by its label.
   * Empty: one button ("Add sound"). Chosen: `musicInfo-…` with the title, plus delete and
   * "Replace". The picker is a TUXModal holding `.MusicPickerView__root`.
   */
  formItem: '[class*="formItem-"]',
  formItemLabel: '[class*="label-"]',
  /** VERIFY: only the Dutch label ("Geluid") was seen; the English ones are TikTok's usual words. */
  soundLabels: ['Sound', 'Sounds', 'Music', 'Geluid', 'Muziek'],
  soundAddButton: '[class*="content-"] > button',
  soundChosenTitle: '[class*="musicInfo-"] [class*="title-"]',
  musicPicker: '.MusicPickerView__root',
  musicPickerClose: '.MusicPickerView__header button',
  musicSearch: '.MusicPanelSearchBar__wrap input',
  /** The picker's tabs, by panel id (not by their translated words). */
  musicForYouTab: '[role="tab"][aria-controls="panel-for_you"]',
  musicForYouPanel: '#panel-for_you',
  musicSearchResults: '.MusicPanelSearchResultList__list',
  /** One track; `data-item-id` = TikTok's music id (the same id as in the JSON, music-source.ts). */
  musicRow: '[role="listitem"][data-item-id]',
  musicRowTitle: '.MusicPanelMusicItem__infoBasicTitle',
  /** The row's "Use" button: picks the track and closes the picker in one click. */
  musicUseButton: '.MusicPickerView__addButton',

  scheduleRadio: 'input[name="postSchedule"][value="schedule"]',
  /** The schedule container's two pickers: date first, then time. */
  pickers: '[data-e2e="schedule_container"] .Picker__trigger',
  pickerValue: '.Picker__value',
  dateTitleMonth: '.DatePicker__titleMonth',
  dateTitleYear: '.DatePicker__titleYear',
  datePrev: '.DatePicker__nav[id$="-prev-button"]',
  dateNext: '.DatePicker__nav[id$="-next-button"]',
  dateCell: '.DatePicker__dayCell',
  dateDay: '.DatePicker__day',
  timeColumn: '.TimePicker__column',
  timeItem: '.TimePicker__item',

  /** The footer's primary button: "Schedule" when the schedule option is on, otherwise "Post". */
  footerPrimary: '[class*="operations-"] button.Button__root--type-primary',
  /** The footer's other buttons ("Save draft", "Discard"): the draft button is told apart by its words only. */
  footerNeutral: '[class*="operations-"] button.Button__root--type-neutral',
  draftWords: ['draft', 'concept'],
  /** Labels the primary button must NEVER have when we click it (publishing right away). */
  postNowTexts: ['post', 'plaatsen', 'posten', 'publiceren', 'nu plaatsen', 'nu posten'],
  /** After scheduling TikTok leaves the upload form (to the content list). */
  doneUrlHints: ['/tiktokstudio/content', '/tiktokstudio/post'],
} as const;
