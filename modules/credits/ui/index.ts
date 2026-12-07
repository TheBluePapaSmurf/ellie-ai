export { CreditsBadge, useCredits, creditKeys } from './credits-badge';

export const creditsMessages = {
  credits: {
    available: '{count, plural, one {# credit} other {# credits}}',
    tooltip: '{reserved, plural, =0 {Available credits} one {# credit is held for images in progress} other {# credits are held for images in progress}}',
    custom: 'Pay per use',
    customTooltip: 'Custom plan: images are billed at cost each month',
  },
} as const;
