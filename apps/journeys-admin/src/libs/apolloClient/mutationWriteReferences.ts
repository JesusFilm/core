import { ApolloLink } from '@apollo/client'
import { getMainDefinition } from '@apollo/client/utilities'
import { Kind, SelectionSetNode, valueFromASTUntyped } from 'graphql'

const writeTargetPaths: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(
    [
      'button',
      'card',
      'icon',
      'image',
      'multiselect',
      'multiselectOption',
      'radioOption',
      'radioQuestion',
      'signUp',
      'spacer',
      'step',
      'textResponse',
      'typography',
      'video'
    ].flatMap((type) => [
      [
        `${type}BlockCreate`,
        ['input.id', 'input.journeyId', 'input.parentBlockId']
      ],
      [
        `${type}BlockUpdate`,
        ['id', 'journeyId', 'parentBlockId', 'input.parentBlockId']
      ]
    ])
  ),
  ...Object.fromEntries(
    [
      'typography',
      'button',
      'hero',
      'regionSwitcher',
      'videoCarousel',
      'journeyList',
      'journey',
      'analytics',
      'regionHeader',
      'regionShare',
      'richText',
      'columns',
      'image',
      'video',
      'featuredMedia'
    ].map((type) => [
      `campaign${type[0].toUpperCase()}${type.slice(1)}BlockCreate`,
      [
        'input.id',
        'input.campaignId',
        'input.pageId',
        'input.parentBlockId',
        'input.regionId',
        'input.slotIds'
      ]
    ])
  ),
  blockDuplicate: ['id', 'journeyId', 'idMap.newId'],
  campaignBlockDuplicate: ['id', 'idMap.newId'],
  stepBlockPositionUpdate: ['input.id'],
  campaignCreate: [],
  createCloudflareUploadByFile: [],
  createCloudflareUploadByUrl: [],
  customDomainCreate: [],
  customDomainUpdate: ['id'],
  hostCreate: [],
  hostUpdate: ['id'],
  hostDelete: ['id'],
  journeyCreate: ['input.id'],
  journeyCollectionCreate: ['input.id', 'input.journeyIds'],
  journeyCollectionUpdate: ['id'],
  journeyDuplicate: [],
  journeyProfileUpdate: [],
  journeyUpdate: ['id'],
  journeyAiTranslateCreate: ['input.journeyId'],
  journeyCustomizationDescriptionTranslate: ['input.journeyId'],
  journeyThemeCreate: ['input.journeyId'],
  qrCodeCreate: [],
  teamUpdate: ['id'],
  userTeamInviteCreate: []
}

function collectTarget(
  value: unknown,
  path: readonly string[],
  references: Set<string>
): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectTarget(item, path, references))
    return
  }
  if (path.length > 0) {
    if (value != null && typeof value === 'object' && path[0] in value)
      collectTarget(
        (value as Record<string, unknown>)[path[0]],
        path.slice(1),
        references
      )
    return
  }
  if (typeof value === 'string') {
    references.add(value)
  }
}

export function mutationWriteReferences(
  operation: ApolloLink.Operation
): Set<string> {
  const references = new Set<string>()
  collectTarget(operation.getContext().editorSnapshotWriteIds, [], references)
  collectTarget(operation.getContext().editorSnapshotJourneyId, [], references)
  const definition = getMainDefinition(operation.query)
  if (definition.kind !== 'OperationDefinition') return references
  const fragments = new Map(
    operation.query.definitions.flatMap((node) =>
      node.kind === Kind.FRAGMENT_DEFINITION
        ? [[node.name.value, node] as const]
        : []
    )
  )
  const visitedFragments = new Set<string>()
  function collectSelections(selectionSet: SelectionSetNode): void {
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        collectSelections(selection.selectionSet)
        continue
      }
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        const name = selection.name.value
        const fragment = fragments.get(name)
        if (fragment && !visitedFragments.has(name)) {
          visitedFragments.add(name)
          collectSelections(fragment.selectionSet)
        }
        continue
      }
      const targetPaths = writeTargetPaths[selection.name.value] ?? [
        'id',
        'ids',
        'journeyId',
        'campaignId',
        'regionId',
        'parentBlockId'
      ]
      for (const targetPath of targetPaths) {
        const [argumentName, ...path] = targetPath.split('.')
        const argument = selection.arguments?.find(
          (argument) => argument.name.value === argumentName
        )
        if (!argument) continue
        collectTarget(
          valueFromASTUntyped(argument.value, operation.variables),
          path,
          references
        )
      }
    }
  }
  collectSelections(definition.selectionSet)
  return references
}
