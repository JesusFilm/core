import { z } from '@hono/zod-openapi'

const TYPE_DESCRIPTION =
  'featureFilm, shortFilm, segment (a chapter or clip), episode, series or collection. Collections have no video of their own; play their children.'

const typeField = z
  .string()
  .openapi({ description: TYPE_DESCRIPTION, example: 'segment' })

const playableField = z.boolean().openapi({
  description:
    'true when getVideo returns media for this item in this language; false for collections'
})

const TermsSchema = z
  .object({
    attribution: z.string().openapi({
      description: 'Show this wherever you show a video',
      example: 'Video from Jesus Film Project® — jesusfilm.org'
    }),
    url: z.string()
  })
  .openapi('Terms')

export const LanguageSchema = z
  .object({
    bcp47: z.string().openapi({ example: 'es' }),
    name: z.string().openapi({ example: 'Spanish, Latin American' }),
    nativeName: z.string().openapi({ example: 'Español' })
  })
  .openapi('Language')

const ParentSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf-0-0' }),
    title: z.string().nullable().openapi({
      description: 'null if the parent is not offered in this language'
    })
  })
  .nullable()
  .openapi('Parent')

const SearchResultSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    type: typeField,
    collection: z.string().openapi({ example: 'JESUS' }),
    parent: ParentSchema,
    title: z.string(),
    playable: playableField,
    durationSeconds: z.number().nullable(),
    imageUrl: z.string().nullable()
  })
  .openapi('SearchResult')

const ChildSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    title: z.string(),
    playable: playableField,
    durationSeconds: z.number().nullable(),
    imageUrl: z.string().nullable(),
    order: z
      .number()
      .openapi({ description: 'Position among all children, 1-based' }),
    type: typeField
  })
  .openapi('Child')

const childrenFields = {
  childrenCount: z
    .number()
    .openapi({ description: 'Children offered in this language' }),
  omittedChildren: z.number().openapi({
    description:
      'Children left out because they are not offered in this language'
  })
}

const MediaSchema = z
  .object({
    durationSeconds: z.number(),
    embed: z.object({
      url: z.string().openapi({
        description:
          "Player URL for an iframe src. Its refId names this video's rendition in this language, so it differs from the video id and between languages; use the URL as given."
      }),
      html: z
        .string()
        .openapi({ description: 'Responsive 16:9 iframe, paste as-is' })
    }),
    hls: z.string().nullable().openapi({ description: 'HLS stream (.m3u8)' }),
    mp4: z.array(
      z.object({
        quality: z.string(),
        width: z.number(),
        height: z.number(),
        sizeInBytes: z.number(),
        url: z.string()
      })
    ),
    shareUrl: z.string().nullable()
  })
  .nullable()
  .openapi('Media', {
    description:
      'null for collections, which have no video of their own, and for videos with no playable stream in this language'
  })

export const VideoSchema = z
  .object({
    id: z.string().openapi({ example: '1_jf6102-0-0' }),
    type: typeField,
    collection: z.string().openapi({ example: 'JESUS' }),
    language: LanguageSchema,
    languages: z
      .array(z.string())
      .openapi({ description: 'Every code this video is offered in' }),
    parent: ParentSchema,
    title: z.string(),
    description: z.string(),
    snippet: z.string().nullable(),
    studyQuestions: z.array(z.string()),
    bibleCitations: z.array(
      z.object({
        book: z.string(),
        osisId: z.string(),
        reference: z.string().openapi({ example: 'Lucas 1:1-2:20' })
      })
    ),
    imageUrl: z.string().nullable(),
    media: MediaSchema,
    hint: z.string().optional(),
    ...childrenFields,
    children: z
      .array(ChildSchema)
      .openapi({ description: 'First 20 children offered in this language' }),
    childrenNextCursor: z.string().nullable().openapi({
      description: 'Pass as cursor to /videos/{id}/children for the rest'
    }),
    untranslated: z.array(z.string()).openapi({
      description:
        'Optional fields with no translation in this language. They are null or empty, never another language.'
    }),
    terms: TermsSchema
  })
  .openapi('Video')

export const SearchResponseSchema = z.object({
  language: LanguageSchema,
  query: z.string(),
  total: z.number(),
  results: z.array(SearchResultSchema),
  nextCursor: z.string().nullable(),
  hint: z.string().optional().openapi({
    description: 'Only when there are no results: why, and what to try next'
  }),
  terms: TermsSchema
})

export const VideoChildrenSchema = z.object({
  id: z.string(),
  language: LanguageSchema,
  ...childrenFields,
  children: z.array(ChildSchema),
  nextCursor: z.string().nullable()
})

export const LanguagesSchema = z.object({ languages: z.array(LanguageSchema) })
