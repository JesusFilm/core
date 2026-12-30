import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import slugify from 'slugify'

import { Prisma } from '@core/prisma/journeys/client'
import { isAppearanceCommand } from '@core/yoga/mcp/appearanceContract'
import { expandCardStarter } from '@core/yoga/mcp/cardStarterContract'
import {
  type EditInput,
  commandRegistry,
  isStructureCommand
} from '@core/yoga/mcp/editContract'
import { type FormCommand, isFormCommand } from '@core/yoga/mcp/formContract'
import {
  type ReadyImage,
  mediaCommand,
  mediaCommandNames,
  mediaSourceKey
} from '@core/yoga/mcp/mediaContract'
import { normalizeActionPhone } from '@core/yoga/mcp/phoneAction'
import {
  type PresentationField,
  type PresentationInverse,
  deriveSubmitRole,
  presentationPatch
} from '@core/yoga/mcp/presentationContract'
import {
  CONNECTED_STEP_GAP,
  STEP_NODE_WIDTH
} from '@core/yoga/mcp/stepNodeBounds'
import { findStepPosition } from '@core/yoga/mcp/stepNodePlacement'
import {
  type ActionValue,
  type BlockReference,
  type ContentCreate,
  type Placement,
  type StructureCommand,
  normalizeActionUrl
} from '@core/yoga/mcp/structureContract'

import {
  type FeatureCheck,
  appearancePlanner,
  requireEditorFeature
} from './mcpAppearance'
import { appearanceEntities } from './mcpAppearanceEntities'
import {
  type ContentBlock,
  assertOwnedButtonIcon,
  authoredButtonIconCount
} from './mcpContent'
import { validateFormDestinations } from './mcpFormDestinations'
import { formLabel } from './mcpFormLabels'
import {
  applyFormCommand,
  createFormContent,
  validateFormIcons,
  validateForms
} from './mcpForms'
import { type MediaProjection, applyMedia } from './mcpMedia'
import {
  initializeStructurePositions,
  placeNewStep,
  preserveDuplicateClearance,
  stepActionRows,
  stepHeight,
  stepLayoutSize,
  stepRoutes
} from './mcpStepPlacement'
import {
  type BlockState,
  type StructurePlan,
  type StructureState,
  children,
  emptyAction,
  emptyBlock,
  finishStructure,
  idOf,
  live,
  loadStructure,
  parentOf,
  requiredString,
  serialize,
  siblingsFrom
} from './mcpStructureState'

export { executeStructure } from './mcpStructureState'
export type { StructureInverse, StructurePlan } from './mcpStructureState'

type Journey = {
  id: string
  teamId?: string | null
  website: boolean | null
  menuStepBlockId: string | null
  socialNodeX: number | null
  socialNodeY: number | null
  logoImageBlockId?: string | null
  primaryImageBlockId?: string | null
} & Partial<import('./mcpStructureState').JourneyState>
const contentTypes = new Set([
  'TypographyBlock',
  'ButtonBlock',
  'SpacerBlock',
  'ImageBlock',
  'VideoBlock',
  'RadioQuestionBlock',
  'MultiselectBlock',
  'TextResponseBlock',
  'SignUpBlock'
])
const actionTypes = new Set([
  'ButtonBlock',
  'RadioOptionBlock',
  'VideoBlock',
  'SignUpBlock',
  'VideoTriggerBlock'
])
const ownedReferences = [
  'coverBlockId',
  'posterBlockId',
  'pollOptionImageBlockId',
  'startIconId',
  'endIconId',
  'submitIconId'
] as const
function fail(): never {
  throw new Error('VALIDATION_FAILED')
}
function missing(): never {
  throw new Error('ACCESS_DENIED_OR_NOT_FOUND')
}
function isPlacementCommand(
  command: EditInput['commands'][number]
): command is Extract<
  EditInput['commands'][number],
  { type: 'block_add' | 'step_add' | 'block_duplicate' | 'step_duplicate' }
> {
  return (
    command.type === 'block_add' ||
    command.type === 'step_add' ||
    command.type === 'block_duplicate' ||
    command.type === 'step_duplicate'
  )
}

/** Complete gestures are projected before acceptance. No provider or network
 * work occurs here. The caller owns the rights, generation and revision locks. */
export async function planStructure(
  tx: Prisma.TransactionClient,
  journey: Journey,
  requestedCommands: EditInput['commands'],
  media?: MediaProjection,
  canEditChat: () => Promise<boolean> = async () => false,
  destinationRoutes?: Parameters<typeof validateFormDestinations>[3],
  appearance: { actorId: string; check: FeatureCheck } = {
    actorId: '',
    check: async () => false
  }
) {
  const state = await loadStructure(tx, journey)
  const starters = requestedCommands.filter(
    (command) => command.type === 'card_starter_apply'
  )
  const explicitCardLayouts = new Set(
    requestedCommands.flatMap((command) => {
      if (command.type === 'card_set' && command.fullscreen !== undefined)
        return [command.blockId]
      if (command.type === 'step_add' && command.card?.fullscreen !== undefined)
        return [`$${command.cardKey}`]
      return []
    })
  )
  const starterPlans = new Map(
    starters.map((command) => {
      const plan = expandCardStarter(command)
      const cardId =
        'id' in command.card ? command.card.id : `$${command.card.local}`
      if (command.starter.kind === 'intro' && explicitCardLayouts.has(cardId))
        plan.commands = plan.commands.filter(
          (operation) => operation.type !== 'card_set'
        )
      return [command, plan]
    })
  )
  const generatedStarterCommands = new Set<EditInput['commands'][number]>(
    [...starterPlans.values()].flatMap((plan) => plan.commands)
  )
  const commands = requestedCommands.flatMap((command) =>
    command.type === 'card_starter_apply'
      ? starterPlans.get(command)!.commands
      : [command]
  )
  const languageCommand = commands.find(
    (command) =>
      command.type === 'journey_details_set' && command.languageId !== undefined
  )
  const finalLanguageId =
    languageCommand?.type === 'journey_details_set'
      ? languageCommand.languageId
      : typeof state.journey.languageId === 'string'
        ? state.journey.languageId
        : media?.languageId
  const websiteCommand = commands.find(
    (command) =>
      command.type === 'journey_appearance_set' && command.website !== undefined
  )
  const finalWebsite =
    websiteCommand?.type === 'journey_appearance_set'
      ? websiteCommand.website === true
      : state.journey.website === true
  const originalPositions = commands.some(
    (command) =>
      command.type === 'step_add' || command.type === 'step_duplicate'
  )
    ? arrangeStructure(state, 'step')
    : new Map<string, { x: number; y: number }>()
  const formLocales = new Map<string, Parameters<typeof formLabel>[1]>()
  const locals = new Map<string, string>()
  const duplicateIdMap: Record<string, string> = Object.create(null)
  const duplicateMaps: StructurePlan['duplicateMaps'] = Object.create(null)
  const copiedImageSources = new Map<string, ReadyImage>()
  const copiedChildOrders = new Map<string, string>()
  const explicitWrites = new Set<string>()
  let activeCommand: (typeof commands)[number] | undefined
  const actionClaims = new Map<
    (typeof commands)[number],
    Array<{ id: string; field: string; before: unknown }>
  >()
  const actionValue = (id: string, field: string): unknown => {
    if (field === 'action') return serialize(state.actions.get(id) ?? null)
    const row: Record<string, unknown> | undefined =
      id === journey.id ? state.journey : state.blocks.get(id)
    if (field.startsWith('settings.')) {
      const settings = row?.settings as Record<string, unknown> | undefined
      return serialize(settings?.[field.slice('settings.'.length)] ?? null)
    }
    return serialize(row?.[field] ?? null)
  }
  const recordActionField = (id: string, field: string) => {
    if (!activeCommand) return
    const fields = actionClaims.get(activeCommand) ?? []
    fields.push({ id, field, before: actionValue(id, field) })
    actionClaims.set(activeCommand, fields)
  }
  const destroyed = new Set<string>()
  const afterAnchors = new Map<string, string>()
  const pendingPlacements = new Map<string, Placement>()
  const inserted = new Set<string>()
  const placing = new Set<string>()
  const assignedRoutes: Array<{
    ownerId: string
    destinationId: string
    action: boolean
  }> = []
  const now = new Date().toISOString()
  const allocate = (key: string): string => {
    if (locals.has(key)) fail()
    const id = randomUUID()
    locals.set(key, id)
    return id
  }
  const resolveId = (ref: BlockReference): string => {
    if ('id' in ref) return ref.id
    return locals.get(ref.local) ?? missing()
  }
  const get = (id: string, type?: string): BlockState => {
    const row = state.blocks.get(id)
    if (!live(row) || (type && row.typename !== type)) missing()
    return row
  }
  const willRemove = (row: BlockState): boolean => {
    const roots = new Set(
      commands.flatMap((command) =>
        command.type === 'block_remove'
          ? [resolveId(command.block)]
          : command.type === 'step_remove'
            ? [resolveId(command.step)]
            : command.type === 'poll_option_remove' ||
                command.type === 'multiselect_option_remove'
              ? [resolveId(command.block)]
              : []
      )
    )
    let current: BlockState | undefined = row
    const seen = new Set<string>()
    while (current) {
      const id = idOf(current)
      if (roots.has(id)) return true
      if (seen.has(id)) fail()
      seen.add(id)
      const parent = parentOf(current)
      current = parent === null ? undefined : state.blocks.get(parent)
    }
    return false
  }
  const resolve = (ref: BlockReference, type?: string) =>
    get(resolveId(ref), type)
  const claim = (id: string, field: string) => {
    if (destroyed.has(id)) fail()
    const key = `${id}\0${field}`
    if (explicitWrites.has(key)) fail()
    explicitWrites.add(key)
    recordActionField(id, field)
  }
  const resolveContentId = (id: string) =>
    id.startsWith('$') ? (locals.get(id.slice(1)) ?? missing()) : id
  const placementFor = (
    command: Extract<(typeof commands)[number], { type: 'block_add' }>
  ): Placement => {
    if ('card' in command) return command.placement
    return command.placement.position === 'end'
      ? command.placement
      : {
          position: command.placement.position,
          anchor: { id: resolveContentId(command.placement.blockId) }
        }
  }
  const create = (
    typename: string,
    id: string,
    parentId: string | null
  ): BlockState => {
    const row = emptyBlock(journey.id, typename, id)
    row.parentBlockId = parentId
    state.blocks.set(id, row)
    state.created.add(id)
    if (state.created.size > 200) throw new Error('LIMIT_EXCEEDED')
    return row
  }
  const stepFor = (row: BlockState): BlockState => {
    let current = row
    const visited = new Set<string>()
    while (current.typename !== 'StepBlock') {
      const id = idOf(current)
      if (visited.has(id) || !parentOf(current)) fail()
      visited.add(id)
      current = get(
        parentOf(current)!,
        current.typename === 'CardBlock' ? 'StepBlock' : undefined
      )
    }
    if (current.parentBlockId !== null) fail()
    const cards = children(state, idOf(current)).filter(
      (child) => child.typename === 'CardBlock'
    )
    if (cards.length !== 1) fail()
    return current
  }
  const cardFor = (row: BlockState): BlockState => {
    const card = get(parentOf(row) ?? missing(), 'CardBlock')
    stepFor(card)
    return card
  }
  const recordPresentation = (
    row: BlockState,
    fields: PresentationField[],
    metadata: Pick<PresentationInverse, 'owner' | 'gate'> = {}
  ) => {
    if (!fields.length) return
    const content = metadata.owner
      ? get(metadata.owner.blockId, 'ButtonBlock')
      : row
    const card = content.typename === 'CardBlock' ? content : cardFor(content)
    const prior = state.presentation.get(idOf(row))
    state.presentation.set(idOf(row), {
      parent: { cardId: idOf(card), stepId: idOf(stepFor(card)) },
      ...prior,
      ...metadata,
      fields: [...new Set([...(prior?.fields ?? []), ...fields])]
    })
  }
  const eligibleContent = (row: BlockState, duplicate = false): void => {
    if (row.parentOrder === null && !pendingPlacements.has(idOf(row))) fail()
    if (contentTypes.has(requiredString(row.typename))) cardFor(row)
    else if (row.typename === 'RadioOptionBlock') {
      const parent = get(parentOf(row) ?? missing(), 'RadioQuestionBlock')
      cardFor(parent)
    } else if (row.typename === 'MultiselectOptionBlock') {
      const parent = get(parentOf(row) ?? missing(), 'MultiselectBlock')
      cardFor(parent)
    } else fail()
    if (duplicate && row.typename === 'VideoBlock') fail()
  }
  const subtree = (root: BlockState): BlockState[] => {
    const result: BlockState[] = [],
      seen = new Set<string>(),
      queue = [root]
    while (queue.length) {
      const row = queue.shift()!,
        id = idOf(row)
      if (seen.has(id)) fail()
      seen.add(id)
      result.push(row)
      if (result.length > 200) throw new Error('LIMIT_EXCEEDED')
      queue.push(...children(state, id))
    }
    return result
  }
  const insert = (row: BlockState, placement: Placement): void => {
    const rowId = idOf(row)
    if (inserted.has(rowId)) return
    if (placing.has(rowId)) fail()
    placing.add(rowId)
    if (placement.position !== 'end') {
      const anchor = resolve(placement.anchor)
      const anchorPlacement = pendingPlacements.get(idOf(anchor))
      if (anchor.parentOrder === null && anchorPlacement)
        insert(anchor, anchorPlacement)
    }
    const parent = parentOf(row)
    const ids = siblingsFrom(state.blocks, parent).filter((id) => id !== row.id)
    let index = ids.length
    if (placement.position !== 'end') {
      const anchor = resolve(placement.anchor)
      if (
        parentOf(anchor) !== parent ||
        anchor.parentOrder === null ||
        anchor.id === row.id
      )
        fail()
      if (parent === null && anchor.typename !== 'StepBlock') fail()
      let anchorId = idOf(anchor)
      if (placement.position === 'after') {
        const key = `${parent}\0${anchorId}`
        anchorId = afterAnchors.get(key) ?? anchorId
        afterAnchors.set(key, idOf(row))
      }
      index = ids.indexOf(anchorId)
      if (index < 0) fail()
      if (placement.position === 'after') index++
    }
    ids.splice(index, 0, idOf(row))
    state.siblingParents.add(parent)
    ids.forEach((id, index) => {
      get(id).parentOrder = index
    })
    inserted.add(rowId)
    placing.delete(rowId)
  }
  const addContent = (
    id: string,
    cardId: string,
    content: ContentCreate
  ): BlockState => {
    const card = get(cardId, 'CardBlock')
    stepFor(card)
    if (
      content.kind === 'poll' ||
      content.kind === 'multiselect' ||
      content.kind === 'response'
    ) {
      formLocales.set(id, 'locale' in content ? content.locale : undefined)
      return createFormContent({ create, allocate, claim }, id, cardId, content)
    }
    const typename = {
      typography: 'TypographyBlock',
      button: 'ButtonBlock',
      spacer: 'SpacerBlock',
      image: 'ImageBlock',
      video: 'VideoBlock'
    }[content.kind]
    const row = create(typename, id, cardId)
    for (const [field, value] of Object.entries(content)) {
      if (field === 'kind' || value === undefined) continue
      claim(
        id,
        field === 'color' && typename === 'TypographyBlock'
          ? 'settings.color'
          : field === 'align' && typename === 'ButtonBlock'
            ? 'settings.alignment'
            : field
      )
    }
    if (content.kind === 'typography') {
      row.content = content.content ?? ''
      row.variant =
        content.variant ??
        (children(state, cardId).some(
          (child) => child.typename === 'TypographyBlock' && child.id !== id
        )
          ? 'body2'
          : 'h1')
      row.align = content.align ?? null
      if (content.color) row.settings = { color: content.color }
    } else if (content.kind === 'button') {
      row.label = content.label ?? ''
      row.variant = content.variant ?? 'contained'
      row.color = content.color ?? 'primary'
      row.size = content.size ?? 'medium'
      row.settings = { alignment: content.align ?? 'justify' }
      const siblings = children(state, cardId)
      row.submitEnabled = deriveSubmitRole(
        'create',
        siblings
          .filter((child) => child.id !== id && !willRemove(child))
          .map((child) => ({
            typename: requiredString(child.typename),
            submitEnabled: child.submitEnabled === true
          }))
      )
      for (const slot of ['startIconId', 'endIconId'] as const) {
        const icon = create('IconBlock', randomUUID(), id)
        row[slot] = icon.id
        recordPresentation(icon, ['name'], { owner: { blockId: id, slot } })
      }
    } else if (content.kind === 'spacer') row.spacing = content.spacing ?? 100
    else if (content.kind === 'image') row.alt = ''
    else if (content.kind === 'video') {
      row.source = 'internal'
      row.autoplay = true
      row.muted = false
      row.fullsize = true
    }
    if (content.kind === 'button')
      recordPresentation(row, [
        'label',
        'variant',
        'color',
        'size',
        'settings.alignment',
        'startIconId',
        'endIconId'
      ])
    else if (content.kind === 'spacer') recordPresentation(row, ['spacing'])
    else if (content.kind === 'typography')
      recordPresentation(row, [
        'content',
        'variant',
        ...(content.align ? ['align' as const] : []),
        ...(content.color ? ['settings.color' as const] : [])
      ])
    return row
  }
  const entities = await appearanceEntities(tx, journey.id, appearance.actorId)
  const appearancePlan = appearancePlanner(state, {
    allocate,
    claim,
    check: appearance.check,
    resolve,
    stepFor,
    removeMenu(id) {
      const root = get(id, 'StepBlock')
      stepFor(root)
      for (const child of subtree(root)) {
        const childId = idOf(child)
        if (
          state.created.has(childId) ||
          destroyed.has(childId) ||
          [...explicitWrites].some((key) => key.startsWith(childId + '\0'))
        )
          fail()
        destroyed.add(childId)
        child.deletedAt = now
      }
      state.siblingParents.add(null)
      state.journey.menuStepBlockId = null
    }
  })
  // Allocate the complete local namespace before resolving any reference.
  for (const command of commands) {
    activeCommand = command
    if (command.type === 'menu_create') {
      appearancePlan.declareMenu(command.key)
    } else if (command.type === 'step_add') {
      allocate(command.key)
      allocate(command.cardKey)
      for (const child of command.content ?? []) allocate(child.key)
    } else if (
      [
        'block_add',
        'step_duplicate',
        'block_duplicate',
        'poll_option_add',
        'multiselect_option_add'
      ].includes(command.type)
    )
      allocate(
        (command as Extract<StructureCommand | FormCommand, { key: string }>)
          .key
      )
  }
  const newSteps = commands.filter(
    (command) =>
      command.type === 'step_add' ||
      command.type === 'step_duplicate' ||
      command.type === 'menu_create'
  ).length
  for (const command of commands) {
    activeCommand = command
    if ('key' in command && 'placement' in command)
      pendingPlacements.set(
        locals.get(command.key)!,
        command.type === 'block_add' ? placementFor(command) : command.placement
      )
  }
  if (newSteps > 20) throw new Error('LIMIT_EXCEEDED')
  // Materialize required descendants before route resolution, including forward locals.
  for (const command of commands) {
    activeCommand = command
    if (command.type !== 'step_add') continue
    const step = create('StepBlock', locals.get(command.key)!, null)
    step.x = command.x ?? null
    step.y = command.y ?? null
    const card = create('CardBlock', locals.get(command.cardKey)!, idOf(step))
    card.parentOrder = 0
    card.fullscreen = true
    Object.assign(card, command.card ?? {})
    if (card.themeMode !== null && card.themeName === null)
      card.themeName = 'base'
    for (const [field, value] of Object.entries(command.card ?? {})) {
      if (value !== undefined) claim(idOf(card), field)
      if (field === 'themeMode') claim(idOf(card), 'themeName')
    }
    for (const [index, child] of (command.content ?? []).entries()) {
      addContent(
        locals.get(child.key)!,
        idOf(card),
        child.content
      ).parentOrder = index
    }
  }
  const starterCardIds = new Set<string>()
  for (const { card } of starters) {
    const target = resolve(card, 'CardBlock')
    const targetId = idOf(target)
    stepFor(target)
    if (
      starterCardIds.has(targetId) ||
      target.coverBlockId !== null ||
      children(state, targetId).length !== 0
    )
      fail()
    starterCardIds.add(targetId)
  }
  for (const command of commands) {
    activeCommand = command
    if (command.type !== 'block_add') continue
    const row = addContent(
      locals.get(command.key)!,
      'card' in command
        ? idOf(resolve(command.card, 'CardBlock'))
        : resolveContentId(command.cardId),
      'card' in command
        ? command.content
        : command.block.kind === 'button'
          ? {
              kind: 'button',
              label: command.block.label,
              variant: command.block.variant,
              size: command.block.size,
              color: command.block.color,
              align: command.block.alignment
            }
          : command.block
    )
    if (!('card' in command)) {
      const value = command.block
      if (value.kind === 'button') {
        for (const slot of ['start', 'end'] as const) {
          const icon = get(requiredString(row[`${slot}IconId`]), 'IconBlock')
          locals.set(`${command.key}.${slot}Icon`, idOf(icon))
          const supplied = value[`${slot}Icon`]
          if (!supplied) continue
          Object.assign(icon, supplied)
          for (const field of Object.keys(supplied)) claim(idOf(icon), field)
          recordPresentation(
            icon,
            supplied.color ? ['name', 'color'] : ['name'],
            {
              owner: { blockId: idOf(row), slot: `${slot}IconId` }
            }
          )
        }
      }
    }
  }
  for (const command of commands) {
    activeCommand = command
    if (
      command.type !== 'poll_option_add' &&
      command.type !== 'multiselect_option_add'
    )
      continue
    const poll = command.type === 'poll_option_add'
    const question = resolve(
      command.question,
      poll ? 'RadioQuestionBlock' : 'MultiselectBlock'
    )
    cardFor(question)
    const option = create(
      poll ? 'RadioOptionBlock' : 'MultiselectOptionBlock',
      locals.get(command.key)!,
      idOf(question)
    )
    option.label = command.label
    claim(idOf(option), 'label')
  }
  const duplicateCommands = commands.filter(
    (command) =>
      command.type === 'step_duplicate' || command.type === 'block_duplicate'
  )
  for (let remaining = [...duplicateCommands]; remaining.length; ) {
    let progress = false
    const next: typeof remaining = []
    for (const command of remaining) {
      activeCommand = command
      const sourceId = resolveId(command.source),
        source = state.blocks.get(sourceId)
      if (!live(source)) {
        next.push(command)
        continue
      }
      if (command.type === 'step_duplicate') {
        if (source.typename !== 'StepBlock' || source.parentBlockId !== null)
          fail()
        stepFor(source)
      } else eligibleContent(source, true)
      const originals = subtree(source),
        mapping = new Map<string, string>()
      originals.forEach((row) =>
        mapping.set(
          idOf(row),
          row.id === source.id ? locals.get(command.key)! : randomUUID()
        )
      )
      duplicateMaps[command.key] = [...mapping].map(([sourceId, blockId]) => ({
        sourceId,
        blockId
      }))
      for (const original of originals) {
        const id = mapping.get(idOf(original))!,
          row = serialize(original)
        if (
          !media &&
          ((original.typename === 'ImageBlock' && original.src) ||
            (original.typename === 'VideoBlock' && original.videoId))
        )
          missing()
        if (media && original.typename === 'ImageBlock' && original.src) {
          const source =
            copiedImageSources.get(idOf(original)) ??
            media.sources.get(
              mediaSourceKey({
                source: 'existingImage',
                blockId: idOf(original)
              })
            )
          if (!source || source.kind !== 'image') missing()
          copiedImageSources.set(id, source)
          Object.assign(row, {
            src: source.src,
            width: source.width,
            height: source.height,
            blurhash: source.blurhash
          })
        }
        row.id = id
        row.slug = null
        row.deletedAt = null
        row.customizable = false
        row.parentBlockId =
          original.id === source.id
            ? parentOf(source)
            : (mapping.get(parentOf(original)!) ?? fail())
        if (row.typename === 'StepBlock') {
          row.nextBlockId = null
        }
        for (const slot of ownedReferences) {
          const ref = original[slot]
          if (ref === null) continue
          if (typeof ref !== 'string' || !mapping.has(ref)) fail()
          const child = state.blocks.get(ref)
          if (!live(child) || child.parentBlockId !== original.id) fail()
          const allowedType = slot.includes('IconId')
            ? ['IconBlock']
            : slot === 'coverBlockId'
              ? ['ImageBlock', 'VideoBlock']
              : ['ImageBlock']
          if (!allowedType.includes(requiredString(child.typename))) fail()
          row[slot] = mapping.get(ref)!
        }
        if (
          command.type === 'block_duplicate' &&
          row.typename === 'ButtonBlock' &&
          row.submitEnabled === true
        )
          row.submitEnabled = false
        if (original.id === source.id) row.parentOrder = null
        else copiedChildOrders.set(id, idOf(original))
        state.blocks.set(id, row)
        state.created.add(id)
        duplicateIdMap[idOf(original)] = id
        const action = state.actions.get(idOf(original))
        if (action) {
          const copied = serialize(action)
          copied.parentBlockId = id
          copied.customizable = false
          const ownerStep = stepFor(original)
          copied.parentStepId = mapping.get(idOf(ownerStep)) ?? idOf(ownerStep)
          if (typeof copied.blockId === 'string') {
            // Keep source-specific action destinations, even when pointing into
            // the copied Step. Only owned containment references are remapped.
            stepFor(get(copied.blockId, 'StepBlock'))
            assignedRoutes.push({
              ownerId: id,
              destinationId: copied.blockId,
              action: true
            })
          }
          if (copied.journeyId !== null && copied.journeyId !== journey.id)
            fail()
          state.actions.set(id, copied)
        }
      }
      progress = true
    }
    if (!progress) missing()
    remaining = next
  }
  // Place the complete newly materialized content before deriving shared submits.
  for (const command of commands) {
    activeCommand = command
    if (isPlacementCommand(command))
      insert(
        get(locals.get(command.key)!),
        command.type === 'block_add' ? placementFor(command) : command.placement
      )
  }
  for (const [id, sourceId] of copiedChildOrders) {
    const row = get(id)
    const sourceOrder = get(sourceId).parentOrder
    if (row.parentOrder === sourceOrder) continue
    row.parentOrder = sourceOrder
    state.siblingParents.add(parentOf(row))
  }
  activeCommand = undefined
  for (const [id, locale] of formLocales) {
    const row = get(id)
    if (
      !['TextResponseBlock', 'MultiselectBlock'].includes(
        requiredString(row.typename)
      )
    )
      continue
    const cardId = parentOf(row) ?? missing()
    if (
      children(state, cardId).some(
        (child) =>
          child.typename === 'ButtonBlock' &&
          child.submitEnabled === true &&
          !willRemove(child)
      )
    )
      continue
    const key = [...locals].find(([, value]) => value === id)?.[0] ?? fail()
    const button = addContent(allocate(key + '.submit'), cardId, {
      kind: 'button',
      label: formLabel('Submit', locale)
    })
    // Generated defaults may be replaced by an explicit command in this batch.
    explicitWrites.delete(`${idOf(button)}\0label`)
    insert(button, { position: 'end' })
  }
  const stepAdds = new Map(
    commands
      .filter((command) => command.type === 'step_add')
      .map((command) => [locals.get(command.key)!, command])
  )
  const predecessors = new Map<string, BlockState>()
  const connecting = new Set<string>()
  const connected = new Set<string>()
  const ambiguous = (): never => {
    throw new Error('AMBIGUOUS_INSERTION')
  }
  const connectAddedStep = (id: string): void => {
    if (connected.has(id)) return
    if (connecting.has(id)) fail()
    connecting.add(id)
    const command = stepAdds.get(id)!
    const step = get(id, 'StepBlock')
    let predecessor: BlockState | undefined
    let successor: BlockState | null = null
    const connectPredecessor = (row: BlockState) => {
      if (stepAdds.has(idOf(row))) connectAddedStep(idOf(row))
      stepFor(row)
      return row
    }
    if (command.connection && command.connection !== 'none') {
      predecessor = connectPredecessor(
        resolve(command.connection.predecessor, 'StepBlock')
      )
      successor =
        command.connection.successor === null
          ? null
          : resolve(command.connection.successor, 'StepBlock')
      if (predecessor.nextBlockId !== (successor?.id ?? null)) fail()
    } else if (
      command.connection !== 'none' &&
      command.placement.position !== 'end'
    ) {
      const anchor = resolve(command.placement.anchor, 'StepBlock')
      if (command.placement.position === 'after') {
        predecessor = connectPredecessor(anchor)
        // Sibling order alone does not authorize replacing an existing edge.
        if (predecessor.nextBlockId !== null) ambiguous()
      } else {
        if (stepAdds.has(idOf(anchor))) connectAddedStep(idOf(anchor))
        const incoming = [...state.blocks.values()].filter(
          (row) =>
            live(row) &&
            row.typename === 'StepBlock' &&
            row.nextBlockId === anchor.id
        )
        if (incoming.length !== 1) ambiguous()
        predecessor = connectPredecessor(incoming[0])
        successor = anchor
      }
    }
    if (predecessor) {
      if (
        predecessor.id === step.id ||
        successor?.id === step.id ||
        successor?.id === predecessor.id
      )
        fail()
      if (successor) stepFor(successor)
      claim(idOf(predecessor), 'nextBlockId')
      predecessor.nextBlockId = id
      assignedRoutes.push({
        ownerId: idOf(predecessor),
        destinationId: id,
        action: false
      })
      if (successor) {
        claim(id, 'nextBlockId')
        step.nextBlockId = successor.id
        assignedRoutes.push({
          ownerId: id,
          destinationId: idOf(successor),
          action: false
        })
      }
      predecessors.set(id, predecessor)
    }
    connecting.delete(id)
    connected.add(id)
  }
  activeCommand = undefined
  for (const id of stepAdds.keys()) connectAddedStep(id)

  const setAction = (row: BlockState, action: ActionValue): void => {
    if (!actionTypes.has(requiredString(row.typename))) fail()
    if (
      row.typename === 'ButtonBlock' ||
      row.typename === 'VideoBlock' ||
      row.typename === 'SignUpBlock'
    )
      cardFor(row)
    else if (row.typename === 'RadioOptionBlock')
      cardFor(get(parentOf(row) ?? missing(), 'RadioQuestionBlock'))
    else cardFor(get(parentOf(row) ?? missing(), 'VideoBlock'))
    if (row.parentOrder === null && row.typename !== 'VideoTriggerBlock') fail()
    const step = stepFor(row),
      id = idOf(row)
    if (
      row.typename === 'ButtonBlock' &&
      row.submitEnabled === true &&
      !['none', 'step'].includes(action.kind)
    )
      fail()
    claim(id, 'action')
    if (action.kind === 'none') {
      state.actions.delete(id)
      return
    }
    const prior = state.actions.get(id),
      next = emptyAction(id)
    next.gtmEventName = prior?.gtmEventName ?? null
    next.customizable = prior?.customizable ?? null
    next.parentStepId = step.id
    if (action.kind === 'step') {
      const destination = resolve(action.destination, 'StepBlock')
      stepFor(destination)
      next.blockId = destination.id
      assignedRoutes.push({
        ownerId: id,
        destinationId: requiredString(next.blockId),
        action: true
      })
    } else if (action.kind === 'link') next.url = normalizeActionUrl(action.url)
    else if (action.kind === 'email') next.email = action.email
    else if (action.kind === 'chat')
      next.chatUrl = normalizeActionUrl(action.chatUrl)
    else {
      next.phone = normalizeActionPhone(action.phone, action.countryCode)
      next.countryCode = action.countryCode
      next.contactAction = action.kind === 'sms' ? 'text' : 'call'
    }
    state.actions.set(id, next)
  }
  const removeContent = (row: BlockState) => {
    recordActionField(idOf(row), 'deletedAt')
    const removed = subtree(row)
    for (const child of removed) {
      const id = idOf(child)
      if (
        destroyed.has(id) ||
        state.created.has(id) ||
        [...explicitWrites].some((key) => key.startsWith(`${id}\0`))
      )
        fail()
      destroyed.add(id)
      child.deletedAt = now
    }
    const parent = parentOf(row)
    state.siblingParents.add(parent)
    // Step order is the sorted sibling order, so gaps are valid. Retaining
    // those values also preserves every surviving incoming route row,
    // including a later sibling whose continuation points at this Step.
    if (row.typename !== 'StepBlock')
      siblingsFrom(state.blocks, parent).forEach((id, index) => {
        get(id).parentOrder = index
      })
    if (row.typename === 'StepBlock') {
      if (state.journey.menuStepBlockId === row.id)
        state.journey.menuStepBlockId = null
    }
    if (row.typename === 'MultiselectOptionBlock') {
      const owner = get(parent ?? missing(), 'MultiselectBlock'),
        count = children(state, idOf(owner)).length
      if (typeof owner.max === 'number')
        owner.max = Math.min(Math.max(owner.max, count > 0 ? 1 : 0), count)
      if (typeof owner.min === 'number')
        owner.min = Math.min(
          Math.max(owner.min, 0),
          count,
          typeof owner.max === 'number' ? owner.max : count
        )
    }
  }
  for (const command of commands) {
    activeCommand = command
    if (isAppearanceCommand(command)) {
      await appearancePlan.apply(command)
      await entities.apply(command, allocate)
      continue
    }
    if ((mediaCommandNames as readonly string[]).includes(command.type)) {
      applyMedia(mediaCommand.parse(command), {
        state,
        resolve,
        claim,
        now,
        playbackWebsite: finalWebsite,
        media: media
          ? {
              ...media,
              website: state.journey.website === true,
              languageId: finalLanguageId
            }
          : undefined
      })
      continue
    }
    if (isPlacementCommand(command)) continue
    if (command.type === 'step_remove' || command.type === 'block_remove') {
      const row =
        command.type === 'step_remove'
          ? resolve(command.step, 'StepBlock')
          : resolve(command.block)
      if (
        command.type === 'step_remove' &&
        state.journey.menuStepBlockId === row.id
      ) {
        await requireEditorFeature(appearance.check, 'websiteMode')
        appearancePlan.features.add('websiteMode')
        if (state.journey.website !== true) fail()
      }
      if (command.type === 'step_remove') stepFor(row)
      else eligibleContent(row)
      removeContent(row)
      continue
    }
    if (
      command.type === 'steps_reorder' ||
      command.type === 'content_reorder'
    ) {
      const parent =
        command.type === 'steps_reorder'
          ? null
          : idOf(resolve(command.card, 'CardBlock'))
      if (parent) stepFor(get(parent))
      const ids = (
        command.type === 'steps_reorder' ? command.steps : command.blocks
      ).map(resolveId)
      const current = siblingsFrom(state.blocks, parent)
      if (
        ids.length !== current.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !current.includes(id))
      )
        fail()
      state.siblingParents.add(parent)
      ids.forEach((id, index) => {
        claim(id, 'parentOrder')
        get(id).parentOrder = index
      })
      continue
    }
    if (command.type === 'step_default_set') {
      const step = resolve(command.step, 'StepBlock')
      stepFor(step)
      claim(idOf(step), 'nextBlockId')
      const destination =
        command.destination === null
          ? null
          : resolve(command.destination, 'StepBlock')
      if (destination) {
        stepFor(destination)
        if (idOf(step) === idOf(destination)) fail()
      }
      step.nextBlockId = destination?.id ?? null
      if (destination)
        assignedRoutes.push({
          ownerId: idOf(step),
          destinationId: idOf(destination),
          action: false
        })
    } else if (command.type === 'action_set')
      setAction(resolve(command.block), command.action)
    else if (command.type === 'step_position_set') {
      const row = resolve(command.step, 'StepBlock')
      stepFor(row)
      claim(idOf(row), 'x')
      claim(idOf(row), 'y')
      row.x = command.x
      row.y = command.y
    } else if (command.type === 'social_position_set') {
      claim(journey.id, 'socialNodeX')
      claim(journey.id, 'socialNodeY')
      state.journey.socialNodeX = command.x
      state.journey.socialNodeY = command.y
    } else if (command.type === 'graph_auto_arrange') {
      const positions = arrangeStructure(state)
      for (const [id, position] of positions) {
        claim(id, 'x')
        claim(id, 'y')
        Object.assign(get(id), position)
      }
      claim(journey.id, 'socialNodeX')
      claim(journey.id, 'socialNodeY')
      state.journey.socialNodeX = -240
      state.journey.socialNodeY = -46
    } else if (command.type === 'card_slug_set') {
      await requireEditorFeature(appearance.check, 'websiteMode')
      appearancePlan.features.add('websiteMode')
      if (state.journey.website !== true) fail()
      const row = resolve(command.step, 'StepBlock')
      stepFor(row)
      claim(idOf(row), 'slug')
      row.slug =
        command.slug === null
          ? null
          : slugify(command.slug, { lower: true, strict: true }) || null
    } else if (isFormCommand(command)) {
      applyFormCommand(
        {
          state,
          allocate,
          create,
          resolve,
          claim,
          cardFor,
          insert,
          setAction,
          remove: removeContent
        },
        command
      )
    } else if (command.type === 'typography_set') {
      const row = get(resolveContentId(command.blockId), 'TypographyBlock')
      cardFor(row)
      for (const field of ['content', 'variant', 'align', 'color'] as const)
        if (command[field] !== undefined)
          claim(idOf(row), field === 'color' ? 'settings.color' : field)
      const result = commandRegistry.typography_set.apply(
        {
          content: row.content as string | null,
          variant: row.variant as string | null,
          align: row.align as string | null,
          settings: row.settings
        },
        command
      )
      Object.assign(row, result.patch)
      recordPresentation(
        row,
        result.inverse.fields.map(({ field }) => field)
      )
    } else if (!isStructureCommand(command)) {
      const row = get(
        resolveContentId(command.blockId),
        commandRegistry[command.type].typename
      )
      const card =
        row.typename === 'CardBlock'
          ? row
          : get(parentOf(row) ?? missing(), 'CardBlock')
      stepFor(card)
      let target = row
      let owner:
        | { blockId: string; slot: 'startIconId' | 'endIconId' }
        | undefined
      if (command.type === 'button_icon_set') {
        const slot = command.slot === 'start' ? 'startIconId' : 'endIconId'
        owner = { blockId: idOf(row), slot }
        if (row[slot] === null) {
          target = create('IconBlock', randomUUID(), idOf(row))
          row[slot] = target.id
          recordPresentation(target, ['name'], { owner })
        } else target = get(requiredString(row[slot]), 'IconBlock')
        await assertOwnedButtonIcon(
          tx,
          row as unknown as ContentBlock, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
          target as unknown as ContentBlock, // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
          state.blocks as unknown as Map<string, ContentBlock> // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- Required by TypeScript 7.
        )
      }
      if (command.type === 'card_chat_set' && !(await canEditChat())) missing()
      for (const { field } of presentationPatch({}, command).fields)
        claim(idOf(target), field)
      const applied = presentationPatch(target, command)
      Object.assign(target, applied.patch)
      recordPresentation(
        target,
        applied.fields.map(({ field }) => field),
        {
          ...(owner ? { owner } : {}),
          ...(command.type === 'card_chat_set'
            ? { gate: 'aiChatEditor' as const }
            : {})
        }
      )
    }
  }
  activeCommand = undefined
  if (!commands.some((command) => command.type === 'graph_auto_arrange')) {
    const initializedPositions = initializeStructurePositions(
      state,
      originalPositions
    )
    const positioning = new Set<string>()
    const positionOf = (row: BlockState) => ({
      x:
        typeof row.x === 'number'
          ? row.x
          : (initializedPositions.get(idOf(row))?.x ?? 0),
      y:
        typeof row.y === 'number'
          ? row.y
          : (initializedPositions.get(idOf(row))?.y ?? 0)
    })
    const stepDuplicates = new Map(
      duplicateCommands
        .filter((command) => command.type === 'step_duplicate')
        .map((command) => [locals.get(command.key)!, command])
    )
    const pending = new Set([...stepAdds.keys(), ...stepDuplicates.keys()])
    const automaticCopies: BlockState[] = []
    const positionNewStep = (id: string): void => {
      if (!pending.has(id)) return
      if (positioning.has(id)) fail()
      positioning.add(id)
      const duplicate = stepDuplicates.get(id)
      if (duplicate) {
        const step = get(id, 'StepBlock')
        const sourceId = resolveId(duplicate.source)
        positionNewStep(sourceId)
        const source = state.blocks.get(sourceId) ?? missing()
        const sourcePosition = positionOf(source)
        if (live(source)) Object.assign(source, sourcePosition)
        const fixed = {
          x: explicitWrites.has(`${id}\0x`),
          y: explicitWrites.has(`${id}\0y`)
        }
        placeNewStep(
          state,
          step,
          {
            x: fixed.x
              ? Number(step.x)
              : sourcePosition.x + STEP_NODE_WIDTH + CONNECTED_STEP_GAP,
            y: fixed.y ? Number(step.y) : sourcePosition.y
          },
          fixed,
          initializedPositions,
          fixed.x && fixed.y ? undefined : (row) => stepLayoutSize(state, row),
          pending
        )
        if (!fixed.x || !fixed.y) automaticCopies.push(step)
        positioning.delete(id)
        pending.delete(id)
        return
      }
      const command = stepAdds.get(id)!
      const step = get(id, 'StepBlock')
      const incoming = siblingsFrom(state.blocks, null).flatMap((sourceId) => {
        if (sourceId === id || positioning.has(sourceId)) return []
        const source = get(sourceId, 'StepBlock')
        const routes = stepRoutes(state, sourceId)
        if (source.nextBlockId !== id && !routes.targets.includes(id)) return []
        return [{ source, ...routes }]
      })
      const route =
        incoming.find(({ continuation }) => continuation === id) ?? incoming[0]
      const anchor =
        predecessors.get(id) ??
        route?.source ??
        (command.placement.position === 'end'
          ? undefined
          : resolve(command.placement.anchor, 'StepBlock'))
      if (anchor) positionNewStep(idOf(anchor))
      if (anchor) Object.assign(anchor, positionOf(anchor))
      const measure =
        anchor && automaticCopies.includes(anchor)
          ? (row: BlockState) => stepLayoutSize(state, row)
          : undefined
      const preferred = anchor ? positionOf(anchor) : { x: 0, y: 0 }
      if (
        anchor &&
        route?.source.id === anchor.id &&
        route.secondary.includes(id)
      )
        preferred.y +=
          (measure?.(anchor).height ?? stepHeight(state, anchor)) +
          CONNECTED_STEP_GAP
      else if (anchor)
        preferred.x +=
          (!route &&
          !predecessors.has(id) &&
          command.placement.position === 'before'
            ? -1
            : 1) *
          ((measure?.(anchor).width ?? STEP_NODE_WIDTH) + CONNECTED_STEP_GAP)
      const fixed = {
        x: command.x !== undefined || explicitWrites.has(`${id}\0x`),
        y: command.y !== undefined || explicitWrites.has(`${id}\0y`)
      }
      if (fixed.x) preferred.x = typeof step.x === 'number' ? step.x : fail()
      if (fixed.y) preferred.y = typeof step.y === 'number' ? step.y : fail()
      placeNewStep(
        state,
        step,
        preferred,
        fixed,
        initializedPositions,
        fixed.x && fixed.y ? undefined : measure,
        pending
      )
      positioning.delete(id)
      pending.delete(id)
    }
    for (const id of [...stepAdds.keys(), ...stepDuplicates.keys()])
      positionNewStep(id)
    preserveDuplicateClearance(state, automaticCopies, initializedPositions)
  }
  // Palette defaults belong to these new recipe blocks, never caller fields.
  for (const { secondaryText } of starterPlans.values()) {
    if (secondaryText)
      resolve({ local: secondaryText }, 'TypographyBlock').color = 'secondary'
  }
  // Legacy mixed Cards remain editable, but a save cannot introduce another
  // foreground child into a mixed composition. Covers are owned media slots.
  for (const card of state.blocks.values()) {
    if (!live(card) || card.typename !== 'CardBlock') continue
    const cardId = idOf(card)
    const content = siblingsFrom(state.blocks, cardId).filter(
      (id) => id !== card.coverBlockId
    )
    if (
      content.length < 2 ||
      !content.some((id) => state.blocks.get(id)?.typename === 'VideoBlock')
    )
      continue
    const originalCard = state.originalBlocks.get(cardId)
    const originalContent = new Set(
      siblingsFrom(state.originalBlocks, cardId).filter(
        (id) => id !== originalCard?.coverBlockId
      )
    )
    if (content.some((id) => !originalContent.has(id))) fail()
  }
  // Derive end navigation only for created foreground videos or Steps whose
  // default was authored in this save. Explicit actions, including clears, win.
  for (const video of state.blocks.values()) {
    const id = idOf(video)
    if (
      !live(video) ||
      video.typename !== 'VideoBlock' ||
      video.parentOrder === null ||
      state.actions.has(id) ||
      explicitWrites.has(`${id}\0action`)
    )
      continue
    const card = state.blocks.get(parentOf(video) ?? '')
    if (
      !live(card) ||
      card.typename !== 'CardBlock' ||
      card.coverBlockId === id
    )
      continue
    const step = stepFor(card)
    if (
      step.nextBlockId === null ||
      (!state.created.has(id) &&
        !explicitWrites.has(`${idOf(step)}\0nextBlockId`))
    )
      continue
    setAction(video, {
      kind: 'step',
      destination: { id: requiredString(step.nextBlockId) }
    })
  }
  // Recheck assigned routes against final projected state. Legacy unresolved
  // references elsewhere remain untouched and do not prevent unrelated edits.
  for (const route of assignedRoutes) {
    const owner = get(route.ownerId)
    const destination = route.action
      ? state.actions.get(route.ownerId)?.blockId
      : owner.nextBlockId
    if (destination !== null && destination !== undefined)
      stepFor(get(requiredString(destination), 'StepBlock'))
  }
  const slugs = new Set<string>()
  for (const row of state.blocks.values()) {
    if (
      live(row) &&
      row.typename === 'CardBlock' &&
      row.fullscreen === true &&
      (explicitWrites.has(`${idOf(row)}\0fullscreen`) ||
        explicitWrites.has(`${idOf(row)}\0coverBlockId`)) &&
      children(state, idOf(row)).some(
        (child) =>
          child.typename === 'VideoBlock' && child.id === row.coverBlockId
      )
    )
      fail()
    if (!live(row) || typeof row.slug !== 'string') continue
    if (slugs.has(row.slug)) fail()
    slugs.add(row.slug)
  }
  // Database uniqueness includes soft-deleted slugs too.
  const changedSlugs = [...state.blocks.values()].filter(
    (row) =>
      row.slug !== null &&
      row.slug !== state.originalBlocks.get(idOf(row))?.slug
  )
  for (const row of changedSlugs)
    if (
      await tx.block.findFirst({
        where: {
          journeyId: journey.id,
          slug: requiredString(row.slug),
          id: { not: idOf(row) }
        }
      })
    )
      fail()
  const changedForms = new Set(
    [...state.blocks]
      .filter(
        ([id, row]) =>
          state.created.has(id) ||
          JSON.stringify(row) !== JSON.stringify(state.originalBlocks.get(id))
      )
      .map(([id]) => id)
  )
  validateForms(state, changedForms)
  await validateFormIcons(tx, state)
  await validateFormDestinations(tx, journey, state, destinationRoutes)
  for (const button of state.blocks.values()) {
    const buttonId = idOf(button)
    if (
      !live(button) ||
      button.typename !== 'ButtonBlock' ||
      (!state.created.has(buttonId) &&
        !explicitWrites.has(`${buttonId}\0action`))
    )
      continue
    const destinationId = state.actions.get(buttonId)?.blockId
    if (typeof destinationId !== 'string') continue
    const card = state.blocks.get(parentOf(button) ?? '')
    if (
      !live(card) ||
      card.typename !== 'CardBlock' ||
      button.parentOrder === null
    )
      continue
    const step = stepFor(card)
    const stepId = idOf(step)
    if (
      step.nextBlockId !== null ||
      explicitWrites.has(`${stepId}\0nextBlockId`) ||
      destinationId === stepId
    )
      continue
    const destination = state.blocks.get(destinationId)
    if (!live(destination) || destination.typename !== 'StepBlock') continue
    stepFor(destination)
    if (
      stepActionRows(state, stepId).length !== 1 ||
      children(state, idOf(card)).some(
        (block) =>
          block.typename === 'MultiselectBlock' &&
          children(state, idOf(block)).length > 0
      )
    )
      continue
    step.nextBlockId = destinationId
  }
  for (const [id, action] of state.actions) {
    if (
      !state.created.has(id) ||
      !live(state.blocks.get(id)) ||
      action.phone === null
    )
      continue
    action.phone = normalizeActionPhone(
      requiredString(action.phone),
      requiredString(action.countryCode)
    )
  }
  const plan = finishStructure(state, now)
  entities.finish(plan)
  plan.requiredFeatures = [...appearancePlan.features]
  if (
    [...new Set([...changedForms, ...state.siblingParents])].some((id) => {
      if (id === null) return false
      const row = state.blocks.get(id)
      return (
        live(row) &&
        ['RadioQuestionBlock', 'MultiselectBlock'].includes(
          requiredString(row.typename)
        ) &&
        children(state, id).length === 0
      )
    })
  )
    plan.warnings.push(
      'An edited question has no options. Add options when ready.'
    )
  if (
    commands.some((command) =>
      (mediaCommandNames as readonly string[]).includes(command.type)
    ) ||
    plan.changes.some((inverse) =>
      inverse.blocks.some((change) =>
        [change.before, change.after].some(
          (row) =>
            row &&
            ((row.typename === 'ImageBlock' && row.src) ||
              (row.typename === 'VideoBlock' && row.videoId))
        )
      )
    )
  )
    for (const inverse of plan.changes) inverse.media = true
  plan.requiresChat ||= commands.some(
    (command) => command.type === 'card_chat_set'
  )
  plan.idMap = Object.fromEntries(locals)
  plan.duplicateIdMap = duplicateIdMap
  plan.duplicateMaps = duplicateMaps
  const changed = new Map<string, Set<string>>()
  for (const change of plan.changedFields) {
    const fields = changed.get(change.blockId) ?? new Set<string>()
    change.fields.forEach((field) => fields.add(field))
    changed.set(change.blockId, fields)
  }
  const contentActions = (content: ContentCreate): number =>
    1 + ('options' in content ? content.options.length : 0)
  plan.actionCount = commands.reduce((total, command) => {
    if (generatedStarterCommands.has(command)) return total
    const createdId = 'key' in command ? locals.get(command.key) : undefined
    if (
      createdId &&
      plan.blockWrites.some((write) => write.id === createdId && write.create)
    ) {
      if (command.type === 'step_add')
        return (
          total +
          1 +
          (command.content ?? []).reduce(
            (sum, child) => sum + contentActions(child.content),
            0
          )
        )
      if (command.type === 'block_add') {
        const content = 'card' in command ? command.content : command.block
        return (
          total +
          1 +
          ('options' in content ? content.options.length : 0) +
          ('block' in command && command.block.kind === 'button'
            ? authoredButtonIconCount(command.block)
            : 0)
        )
      }
      return total + 1
    }
    const authoredChange = actionClaims
      .get(command)
      ?.some(({ id, field, before }) => {
        if (isDeepStrictEqual(before, actionValue(id, field))) return false
        if (field === 'action')
          return plan.actionWrites.some((write) => write.id === id)
        const fields = changed.get(id)
        return (
          fields?.has(field) ||
          (fields?.has('created') && state.created.has(id))
        )
      })
    const entityChange = plan.entityWrites?.some((write) => {
      if (command.type === 'journey_fonts_set')
        return (
          write.kind === 'theme' &&
          (write.before === null ||
            write.fields.some((field) => command[field] !== undefined))
        )
      if (command.type === 'chat_button_add')
        return write.id === locals.get(command.key) && write.before === null
      if (command.type === 'chat_button_remove')
        return write.id === command.chatButtonId && write.after === null
      if (command.type === 'chat_button_set')
        return (
          write.id === command.chatButtonId &&
          write.fields.some((field) => field in command)
        )
      return false
    })
    return total + Number(Boolean(authoredChange || entityChange))
  }, 0)
  // A preset is one action. Only caller-authored overrides add nested actions;
  // recipe defaults, wrappers and default icons do not represent more gestures.
  for (const { starter } of starters) {
    const authoredOverrides = Object.entries(starter).reduce(
      (count, [field, value]) => {
        if (field === 'kind' || field === 'source' || value === undefined)
          return count
        return count + (Array.isArray(value) ? value.length : 1)
      },
      0
    )
    plan.actionCount += 1 + authoredOverrides
  }
  return plan
}

/** Arrange main continuations first, then branches below their source Steps. */
export function arrangeStructure(
  state: StructureState,
  bounds: 'step' | 'rendered' = 'rendered'
): Map<string, { x: number; y: number }> {
  const steps = siblingsFrom(state.blocks, null)
  const unvisited = new Set(steps)
  const positions = new Map<string, { x: number; y: number }>()
  const occupied: Array<{
    x: number
    y: number
    width: number
    height: number
  }> = []
  const branches: Array<{ id: string; x: number; y: number }> = []
  const placePath = (start: string, startX: number, startY: number) => {
    let id: string | undefined = start
    let x = startX
    let y = startY
    while (id !== undefined && unvisited.has(id)) {
      unvisited.delete(id)
      const step = state.blocks.get(id)!
      const { width, height } =
        bounds === 'rendered'
          ? stepLayoutSize(state, step)
          : { width: STEP_NODE_WIDTH, height: stepHeight(state, step) }
      const position = findStepPosition(
        { x, y },
        { x: true, y: false },
        height,
        occupied,
        width
      )
      positions.set(id, position)
      occupied.push({ ...position, width, height })
      const { continuation, secondary } = stepRoutes(state, id)
      branches.push(
        ...secondary.map((target) => ({
          id: target,
          x,
          y: position.y + height + CONNECTED_STEP_GAP
        }))
      )
      id = continuation
      x += width + CONNECTED_STEP_GAP
      y = position.y
    }
  }
  while (unvisited.size) {
    const branch = branches.shift()
    if (branch) placePath(branch.id, branch.x, branch.y)
    else placePath(unvisited.values().next().value!, 0, -8)
  }
  return positions
}
