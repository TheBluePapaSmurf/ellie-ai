/** Copy owned by the web shell itself (navigation, placeholders). */
export const shellMessages = {
  shell: {
    skipToContent: 'Skip to content',
    nav: {
      main: 'Main',
      dashboard: 'Dashboard',
      studio: 'Studio',
      products: 'Products',
      templates: 'Templates',
      daily: 'Daily Drops',
      media: 'Media',
      account: 'Account',
      admin: 'Admin',
      openStudioMenu: 'Open Studio menu',
      accountMenu: 'Account menu',
      signOut: 'Sign out',
    },
    studio: {
      image: { title: 'Single image', body: 'One product, one template, one image.' },
      carousel: { title: 'Carousel', body: 'Problem, solution, buy now: a 3-slide story planned by Ellie.' },
      chat: { title: 'WhatsApp chat', body: 'A jealous friend, your deal and the cart: a chat screenshot written by Ellie.' },
      bulk: { title: 'Bulk generation', body: 'Hundreds of images in one run.' },
      avatar: { title: 'Avatar Studio', body: 'Design the person who presents your product.' },
      video: { title: 'Video', body: 'Product videos.' },
      comingSoon: 'Coming soon',
    },
    placeholder: {
      inProgress: 'This part of Ellie is being built. It will appear here in an upcoming alpha update.',
      video: 'Video generation isn’t available yet. Image tools come first.',
      backToDashboard: 'Back to dashboard',
    },
    auth: {
      heroCaption: 'Every image is framed for the feed: 9:16, with room left for captions and buttons.',
    },
  },
} as const;
