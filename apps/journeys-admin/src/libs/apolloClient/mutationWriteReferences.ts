import { ApolloLink } from '@apollo/client'
import { getMainDefinition } from '@apollo/client/utilities'
import { valueFromASTUntyped } from 'graphql'

const writeTargetArguments: Readonly<Record<string, readonly string[]>> = {
  campaignCreate: [],
  createCloudflareUploadByFile: [],
  createCloudflareUploadByUrl: [],
  customDomainCreate: [],
  customDomainUpdate: ['id'],
  hostCreate: [],
  hostUpdate: ['id'],
  hostDelete: ['id'],
  journeyCreate: ['input'],
  journeyCollectionCreate: ['input'],
  journeyCollectionUpdate: ['id'],
  journeyDuplicate: [],
  journeyProfileUpdate: [],
  journeyUpdate: ['id'],
  qrCodeCreate: [],
  teamUpdate: ['id'],
  userTeamInviteCreate: []
}

function collectReferences(value: unknown, references: Set<string>): void {
  if (typeof value === 'string') {
    references.add(value)
    return
  }
  if (value != null && typeof value === 'object')
    Object.values(value).forEach((item) => collectReferences(item, references))
}

export function mutationWriteReferences(
  operation: ApolloLink.Operation
): Set<string> {
  const references = new Set<string>()
  collectReferences(operation.getContext().editorSnapshotWriteIds, references)
  const definition = getMainDefinition(operation.query)
  if (definition.kind !== 'OperationDefinition') return references
  for (const selection of definition.selectionSet.selections) {
    if (selection.kind !== 'Field') {
      collectReferences(operation.variables, references)
      continue
    }
    const targetArguments = writeTargetArguments[selection.name.value]
    for (const argument of selection.arguments ?? []) {
      if (targetArguments && !targetArguments.includes(argument.name.value))
        continue
      const value: unknown = valueFromASTUntyped(
        argument.value,
        operation.variables
      )
      if (selection.name.value === 'journeyCreate') {
        if (value != null && typeof value === 'object' && 'id' in value)
          collectReferences(value.id, references)
        continue
      }
      if (selection.name.value === 'journeyCollectionCreate') {
        if (value != null && typeof value === 'object' && 'journeyIds' in value)
          collectReferences(value.journeyIds, references)
        continue
      }
      collectReferences(value, references)
    }
  }
  return references
}
