/**
 * Why a post didn't make it, in plain Dutch for the popup (pure, tested). The extension reports the
 * technical step + message to Ellie; the user sees these sentences instead.
 */
const BY_STEP: Record<string, string> = {
  upload: 'TikTok sloeg een van de foto’s niet op, ook niet na 3 pogingen. Probeer “Rustig uploaden” onder Meer instellingen.',
  photos: 'Niet alle foto’s stonden in TikTok, dus de post is niet ingepland (er komt nooit een halve carrousel online).',
  description: 'De tekst bij de post bleef niet staan in TikTok.',
  login: 'Je bent in deze Chrome niet ingelogd op TikTok.',
  'tiktok-account': 'Er is op een ander TikTok-account ingelogd.',
  'studio-crashed': 'TikTok Studio liep vast (“Er is iets misgegaan”).',
  timeout: 'TikTok Studio deed er te lang over.',
  tab: 'Het TikTok-tabblad werd gesloten of reageerde niet.',
  download: 'De foto’s konden niet uit Ellie worden opgehaald.',
  schedule: 'De datum en tijd konden niet worden ingesteld.',
  'schedule-date': 'De datum kon niet worden ingesteld.',
  'schedule-time': 'De tijd kon niet worden ingesteld.',
  confirm: 'TikTok bevestigde het inplannen niet. Kijk in TikTok Studio of de post er staat.',
  draft: 'TikTok bevestigde het concept niet. Kijk in TikTok Studio bij Concepten.',
  unconfirmed: 'Het is niet zeker of TikTok de post heeft opgeslagen. Kijk in TikTok Studio; Ellie probeert deze post niet opnieuw.',
  'product-link': 'Het product kon niet aan de post worden gekoppeld.',
  'test-mode': 'Testmodus: gestopt vlak voor het inplannen.',
};

export function plainReason(step: string | null | undefined, error?: string | null): string {
  // The account check already speaks plain Dutch, with the handles in it.
  if (step === 'tiktok-account' && error) return error;
  return (step && BY_STEP[step]) || 'Er ging iets mis in TikTok Studio.';
}

/** Roughly how long planning takes: about 2½ minutes per post (photos, text, link, time), slower with "Rustig uploaden". */
export function durationText(posts: number, slowUpload: boolean): string {
  const minutes = Math.max(1, Math.round(posts * (slowUpload ? 4 : 2.5)));
  if (minutes < 60) return `ongeveer ${minutes} minuten`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round((minutes % 60) / 5) * 5;
  return `ongeveer ${hours} uur${rest ? ` en ${rest} minuten` : ''}`;
}
