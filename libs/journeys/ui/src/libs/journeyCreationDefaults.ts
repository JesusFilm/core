export const journeyCreationDefaults = {
  title: 'Untitled Journey',
  description:
    'Use journey description for notes about the audience, topic, traffic source, etc. Only you and other editors can see it.',
  languageId: '529',
  themeMode: 'dark',
  coverImage: {
    src: 'https://images.unsplash.com/photo-1524414287096-c7fb74ab3ba0?w=854&q=50',
    alt: 'two hot air balloons in the sky',
    blurhash: 'LgFiG+59PC=s|AE3XT$gnjngs7Ne'
  },
  headline: { variant: 'h3', content: 'The Journey Is On' },
  body: {
    variant: 'body1',
    content: '"Go, and lead the people on their way..."'
  },
  caption: { variant: 'caption', content: 'Deuteronomy 10:11' }
} as const
