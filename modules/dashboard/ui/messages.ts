export const dashboardMessages = {
  dashboard: {
    greeting: 'Good to see you, {name}.',
    intro: 'Here’s where your TikTok Shop content starts.',
    gettingStarted: {
      title: 'Your first product image in three steps',
      steps: {
        product: {
          title: 'Add a product',
          body: 'Name, brand and up to four reference photos. You only do this once.',
          cta: 'Open products',
        },
        template: {
          title: 'Pick a template',
          body: 'Product only, or a person holding your product.',
          cta: 'Open Studio',
        },
        generate: {
          title: 'Generate and download',
          body: 'Images are saved to Media, ready to edit or post.',
          cta: 'Open Media',
        },
      },
    },
    recent: {
      title: 'Recent creations',
      empty: 'Nothing here yet. Images you create show up here and in Media.',
    },
  },
} as const;
