export const customPlanMessages = {
  customPlan: {
    title: 'Custom plan · pay for what you use',
    spent: '{amount} in {month}',
    images: '{count, plural, one {# image} other {# images}}',
    held: '{amount} for images in progress',
    explain:
      'No credits needed: every image is billed at cost, which is the model’s API cost plus 5% for cloud costs{margin, select, 0 {} other { plus a {margin}% margin}}. You get one invoice per month (excl. VAT). Failed images are never billed.',
    capLabel: 'Monthly limit',
    cap: '{used} of your {cap} monthly limit',
    noCap: 'No monthly limit.',
    byModel: 'This month by model',
    nothingYet: 'No images yet this month.',
    prices: 'Price per image',
    batch: 'Economy {amount}',
    pricesNote: 'Excl. VAT. Adjustments are billed like a new image.',
  },
};
