import {
  ASTNode,
  FragmentDefinitionNode,
  GraphQLError,
  Kind,
  SelectionSetNode,
  ValidationContext,
  ValidationRule
} from 'graphql'
import { Plugin, createSchema, createYoga } from 'graphql-yoga'

import { AgentsError, getMedia, listLanguages } from './service'

export const MAX_DEPTH = 4
export const MAX_COST = 40
const ROOT_FIELD_COST = 10

const typeDefs = /* GraphQL */ `
  type Query {
    media(id: ID!, language: String!): Media!
    languages(mediaId: ID!): [Language!]!
  }

  type Language {
    code: String!
    name: String!
  }

  type BibleCitation {
    book: String!
    osisId: String!
    reference: String!
  }

  type Mp4 {
    quality: String!
    width: Int!
    height: Int!
    sizeInBytes: Float!
    url: String!
  }

  type Media {
    mediaId: ID!
    language: Language!
    title: String!
    description: String!
    snippet: String
    studyQuestions: [String!]!
    bibleCitations: [BibleCitation!]!
    durationSeconds: Int!
    imageUrl: String
    hls: String
    shareUrl: String
    downloadable: Boolean!
    mp4: [Mp4!]!
    untranslated: [String!]!
  }
`

function toGraphQLError(error: unknown): unknown {
  if (!(error instanceof AgentsError)) return error
  return new GraphQLError(error.message, {
    extensions: { code: error.code.toUpperCase(), ...error.details }
  })
}

const schema = createSchema({
  typeDefs,
  resolvers: {
    Query: {
      media: async (_: unknown, args: { id: string; language: string }) =>
        getMedia(args.id, args.language).catch((e: unknown) => {
          throw toGraphQLError(e)
        }),
      languages: async (_: unknown, args: { mediaId: string }) =>
        listLanguages(args.mediaId).catch((e: unknown) => {
          throw toGraphQLError(e)
        })
    }
  }
})

function isIntrospection(name: string): boolean {
  return name.startsWith('__')
}

function measure(
  selectionSet: SelectionSetNode,
  fragments: Record<string, FragmentDefinitionNode>,
  depth: number,
  visited: Set<string>
): { depth: number; cost: number } {
  let maxDepth = depth
  let cost = 0
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      if (isIntrospection(selection.name.value)) continue
      cost += depth === 0 ? ROOT_FIELD_COST : 1
      if (selection.selectionSet != null) {
        const inner = measure(
          selection.selectionSet,
          fragments,
          depth + 1,
          visited
        )
        maxDepth = Math.max(maxDepth, inner.depth)
        cost += inner.cost
      } else {
        maxDepth = Math.max(maxDepth, depth + 1)
      }
      continue
    }
    if (selection.kind === Kind.INLINE_FRAGMENT) {
      const inner = measure(selection.selectionSet, fragments, depth, visited)
      maxDepth = Math.max(maxDepth, inner.depth)
      cost += inner.cost
      continue
    }
    const name = selection.name.value
    const fragment = fragments[name]
    if (fragment == null || visited.has(name)) continue
    const inner = measure(
      fragment.selectionSet,
      fragments,
      depth,
      new Set([...visited, name])
    )
    maxDepth = Math.max(maxDepth, inner.depth)
    cost += inner.cost
  }
  return { depth: maxDepth, cost }
}

const limitsRule: ValidationRule = (context: ValidationContext) => {
  const fragments: Record<string, FragmentDefinitionNode> = {}
  for (const definition of context.getDocument().definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments[definition.name.value] = definition
    }
  }
  return {
    OperationDefinition(node) {
      const { depth, cost } = measure(
        node.selectionSet,
        fragments,
        0,
        new Set()
      )
      const nodes: ASTNode[] = [node]
      if (depth > MAX_DEPTH) {
        context.reportError(
          new GraphQLError(
            `Query depth ${depth} exceeds the limit of ${MAX_DEPTH}. Ask only for the fields you need.`,
            { nodes, extensions: { code: 'QUERY_TOO_DEEP' } }
          )
        )
      }
      if (cost > MAX_COST) {
        context.reportError(
          new GraphQLError(
            `Query cost ${cost} exceeds the limit of ${MAX_COST}. Each media or languages call costs ${ROOT_FIELD_COST}, each other field 1.`,
            { nodes, extensions: { code: 'QUERY_TOO_COMPLEX' } }
          )
        )
      }
    }
  }
}

const limitsPlugin: Plugin = {
  onValidate({ addValidationRule }) {
    addValidationRule(limitsRule)
  }
}

export const yoga = createYoga({
  schema,
  graphqlEndpoint: '/agents/graphql',
  graphiql: true,
  maskedErrors: true,
  plugins: [limitsPlugin]
})
