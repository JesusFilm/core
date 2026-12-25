import type { AuthoringFeature } from '@core/yoga/mcp/authoringContract'
import {
  type ReadResult,
  maxStructuredResultBytes
} from '@core/yoga/mcp/readContract'

const commandFeatures: Record<string, AuthoringFeature> = {
  card_chat_set: 'aiChatEditor',
  tracking_set: 'editJourneyTrackingMetrics',
  card_slug_set: 'websiteMode',
  menu_create: 'websiteMode',
  menu_remove: 'websiteMode'
}

export function availableCommand(
  command: string,
  features: AuthoringFeature[]
) {
  return (
    !commandFeatures[command] || features.includes(commandFeatures[command])
  )
}

export function availableMediaSlot(slot: string, features: AuthoringFeature[]) {
  return slot !== 'logo' || features.includes('websiteMode')
}

/** Only capability fields change. The owner payload and its hash stay separate. */
export function projectCapabilities(
  data: ReadResult,
  features: AuthoringFeature[]
): ReadResult {
  if (data.kind === 'operation_failure' || data.kind === 'read_failure')
    return data
  const projected = structuredClone(data)
  const projectCommands = (capabilities: Record<string, unknown>) => {
    if (Array.isArray(capabilities.commands))
      capabilities.commands = capabilities.commands.filter(
        (command) =>
          typeof command === 'string' && availableCommand(command, features)
      )
  }
  projectCommands(projected)
  if (Array.isArray(projected.journeys))
    for (const journey of projected.journeys)
      if (journey && typeof journey === 'object')
        projectCommands(journey as Record<string, unknown>)
  if (
    projected.kind === 'journey_history' &&
    Array.isArray(projected.entries)
  ) {
    for (const key of ['undoEntryId', 'redoEntryId']) {
      const entry = projected.entries.find(
        (entry: { entryId: string }) => entry.entryId === projected[key]
      ) as
        | { eligible?: boolean; requiredFeatures?: AuthoringFeature[] }
        | undefined
      // Missing requirement metadata from an older owner cannot advertise
      // history eligibility through this version of the migration contract.
      if (
        !entry?.eligible ||
        !entry.requiredFeatures ||
        entry.requiredFeatures.some((feature) => !features.includes(feature))
      ) {
        if (entry) entry.eligible = false
        projected[key] = null
      }
    }
  }
  // Tracking approval cannot grant a command withheld by the journey owner.
  projected.availableFeatures = features.filter(
    (feature) =>
      feature !== 'mediaLibrary' &&
      (feature !== 'editJourneyTrackingMetrics' ||
        !Array.isArray(projected.commands) ||
        (projected.commands as string[]).includes('tracking_set'))
  )
  // Capability filtering must not evict content from a full authorized page.
  // The filtered commands remain authoritative discovery when there is no room
  // for the optional actor summary; execution always evaluates again.
  if (Buffer.byteLength(JSON.stringify(projected)) > maxStructuredResultBytes)
    delete projected.availableFeatures
  return projected
}

/** Remove gated alternatives and fields from the advertised JSON Schema. */
export function projectCommandSchema<T extends Record<string, unknown>>(
  schema: T,
  features: AuthoringFeature[]
): T {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value.map(visit).filter((value) => value !== undefined)
    if (!value || typeof value !== 'object') return value
    const object = value as Record<string, unknown>
    const properties = object.properties as
      | Record<string, { const?: string }>
      | undefined
    const command = properties?.type?.const
    if (command && !availableCommand(command, features)) return undefined
    const slot = properties?.slot?.const
    if (slot && !availableMediaSlot(slot, features)) return undefined
    const result = Object.fromEntries(
      Object.entries(object).map(([key, value]) => [key, visit(value)])
    )
    if (
      command === 'journey_appearance_set' &&
      !features.includes('websiteMode')
    ) {
      const properties = result.properties as Record<string, unknown>
      delete properties.website
      delete properties.menuButtonIcon
    }
    return result
  }
  return visit(schema) as T
}
