export const billingMessages = {
  billing: {
    title: 'Plan and credits',
    intro: 'Credits pay for images: an image costs 20–120 credits, depending on the model.',
    credits: {
      available: '{count, plural, one {# credit available} other {# credits available}}',
      fromSubscription: '{count} from this month’s plan · renews {date}',
      fromSubscriptionNoDate: '{count} from this month’s plan',
      held: '{count} held for images in progress',
      expiryNote: 'Plan credits refresh every month; unused plan credits don’t carry over. Your free starter credits never expire.',
    },
    current: {
      none: 'You’re on the free alpha credits.',
      active: 'You’re on {plan}.',
      cancelling: '{plan} ends on {date}. You keep your credits until then.',
      pastDue: 'Your last payment didn’t go through. Update your card to keep your plan.',
      canceled: 'Your plan has ended.',
    },
    plans: {
      perMonth: '/month',
      credits: '{count} credits a month',
      choose: 'Choose {plan}',
      current: 'Current plan',
      change: 'Change plan',
    },
    manage: 'Manage subscription',
    manageHint: 'Change plan, update your card, download invoices or cancel.',
    notConfigured: 'Payments aren’t set up in this environment yet. Plans are shown for reference.',
    redirecting: 'Opening secure checkout…',
    checkoutSuccess: 'Payment received. Your credits arrive within a minute.',
    checkoutCancelled: 'Checkout was cancelled. Nothing was charged.',
  },
} as const;
