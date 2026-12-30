import { mockDeep } from 'vitest-mock-extended'

import { Prisma } from '@core/prisma/journeys/client'
import type { EditInput } from '@core/yoga/mcp/editContract'

import {
  JourneyPlanRejection,
  journeyHistoryRequirements,
  planJourneyEdit
} from './mcpJourneyPlanning'
import { emptyAction, emptyBlock } from './mcpStructureState'

function resolved(value: unknown): never {
  return Promise.resolve(value) as never
}

function fixture() {
  const tx = mockDeep<Prisma.TransactionClient>()
  const journey = {
    id: 'journey',
    website: false,
    menuStepBlockId: null,
    socialNodeX: null,
    socialNodeY: null
  }
  const blocks = [
    {
      ...emptyBlock('journey', 'StepBlock', 'step'),
      parentOrder: 0,
      x: 0,
      y: 0
    },
    {
      ...emptyBlock('journey', 'CardBlock', 'card'),
      parentBlockId: 'step',
      parentOrder: 0
    },
    {
      ...emptyBlock('journey', 'TypographyBlock', 'text'),
      parentBlockId: 'card',
      parentOrder: 0,
      content: 'Original'
    }
  ] as unknown as Prisma.BlockGetPayload<Record<string, never>>[]
  const actions: Prisma.ActionGetPayload<Record<string, never>>[] = []
  tx.$queryRaw.mockResolvedValue([])
  tx.block.count.mockResolvedValue(1)
  tx.journey.findFirst.mockResolvedValue(null)
  tx.block.findFirst.mockResolvedValue(null)
  tx.action.findMany.mockResolvedValue(actions)
  tx.action.count.mockResolvedValue(0)
  tx.block.findUnique.mockImplementation(({ where }) =>
    resolved(blocks.find(({ id }) => id === where.id) ?? null)
  )
  tx.block.findMany.mockImplementation(({ where } = {}) =>
    resolved(
      blocks
        .filter(
          (block) =>
            (typeof where?.parentBlockId !== 'string' ||
              block.parentBlockId === where.parentBlockId) &&
            (where?.deletedAt !== null || block.deletedAt === null)
        )
        .map((block) => ({
          ...block,
          action:
            actions.find((action) => action.parentBlockId === block.id) ?? null
        }))
    )
  )
  tx.block.findUniqueOrThrow.mockImplementation(({ where }) =>
    resolved(blocks.find(({ id }) => id === where.id)!)
  )
  tx.block.update.mockImplementation(({ where, data }) => {
    const block = blocks.find(({ id }) => id === where.id)!
    Object.assign(block, data)
    return resolved(block)
  })
  tx.block.create.mockImplementation(({ data }) => {
    const block = {
      ...emptyBlock('journey', String(data.typename), String(data.id)),
      ...data
    } as unknown as Prisma.BlockGetPayload<Record<string, never>>
    blocks.push(block)
    return resolved(block)
  })
  tx.action.upsert.mockImplementation(({ where, create, update }) => {
    let action = actions.find(
      (action) => action.parentBlockId === where.parentBlockId
    )
    if (action) Object.assign(action, update)
    else {
      action = create as Prisma.ActionGetPayload<Record<string, never>>
      actions.push(action)
    }
    return resolved(action)
  })
  return { tx, journey, blocks, actions }
}

describe('Journey edit planning', () => {
  it('reads Card siblings once per forward pass for multiple additions', async () => {
    const { tx, journey, blocks } = fixture()
    const commands: EditInput['commands'] = [
      {
        type: 'block_add',
        key: 'first',
        cardId: 'card',
        placement: { position: 'before', blockId: 'text' },
        block: { kind: 'spacer' }
      },
      {
        type: 'block_add',
        key: 'second',
        cardId: 'card',
        placement: { position: 'end' },
        block: { kind: 'spacer' }
      }
    ]
    await planJourneyEdit(tx, journey, { commands })
    expect(tx.block.findMany).toHaveBeenCalledTimes(1)
    expect(tx.block.findMany).toHaveBeenLastCalledWith({
      where: { journeyId: 'journey', parentBlockId: 'card', deletedAt: null }
    })
    expect(blocks[2].parentOrder).toBe(0)

    const commit = await planJourneyEdit(tx, journey, { commands })
    expect(tx.block.findMany).toHaveBeenCalledTimes(2)
    const saved = await commit.execute()
    expect(
      blocks.filter(({ parentBlockId }) => parentBlockId === 'card')
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: saved.receiptFields.idMap.first,
          parentOrder: 0
        }),
        expect.objectContaining({ id: 'text', parentOrder: 1 }),
        expect.objectContaining({
          id: saved.receiptFields.idMap.second,
          parentOrder: 2
        })
      ])
    )
  })

  it('reads Card siblings once per history pass for multiple restorations and submit-role checks', async () => {
    const { tx, journey, blocks } = fixture()
    blocks[2].typename = 'TextResponseBlock'
    const creation = await planJourneyEdit(tx, journey, {
      commands: [
        {
          type: 'block_add',
          key: 'spacer',
          cardId: 'card',
          placement: { position: 'before', blockId: 'text' },
          block: { kind: 'spacer' }
        },
        ...['first', 'second'].map((key) => ({
          type: 'block_add' as const,
          key,
          cardId: 'card',
          placement: { position: 'end' as const },
          block: { kind: 'button' as const, label: key }
        }))
      ]
    })
    const saved = await creation.execute()
    const entry = history(saved.changes)
    const siblingReads = () =>
      tx.block.findMany.mock.calls.filter(
        ([args]) => args?.where?.parentBlockId === 'card'
      ).length
    for (const direction of ['undo', 'redo'] as const) {
      tx.block.findMany.mockClear()
      await planJourneyEdit(tx, journey, { entry, direction })
      expect(siblingReads()).toBe(1)
      const commit = await planJourneyEdit(tx, journey, { entry, direction })
      expect(siblingReads()).toBe(2)
      await commit.execute()
      expect(blocks[2].parentOrder).toBe(direction === 'undo' ? 0 : 1)
    }
    expect(
      blocks.find(({ id }) => id === saved.receiptFields.idMap.first)
    ).toMatchObject({
      deletedAt: null,
      submitEnabled: true
    })
    expect(
      blocks.find(({ id }) => id === saved.receiptFields.idMap.second)
    ).toMatchObject({
      deletedAt: null,
      submitEnabled: false
    })
  })

  it('preserves content edits and history on an existing legacy mixed Card', async () => {
    const { tx, journey, blocks } = fixture()
    blocks.push({
      ...emptyBlock('journey', 'VideoBlock', 'video'),
      parentBlockId: 'card',
      parentOrder: 1
    } as unknown as (typeof blocks)[number])
    const creation = await planJourneyEdit(tx, journey, {
      commands: [
        { type: 'typography_set', blockId: 'text', content: 'Updated' }
      ]
    })
    const saved = await creation.execute()
    expect(blocks[2].content).toBe('Updated')
    for (const direction of ['undo', 'redo'] as const) {
      const plan = await planJourneyEdit(tx, journey, {
        entry: history(saved.changes),
        direction
      })
      await plan.execute()
      expect(blocks[2].content).toBe(
        direction === 'undo' ? 'Original' : 'Updated'
      )
      expect(blocks[3]).toMatchObject({ deletedAt: null, parentOrder: 1 })
    }
    await expect(
      planJourneyEdit(tx, journey, {
        commands: [
          {
            type: 'block_add',
            key: 'spacer',
            cardId: 'card',
            placement: { position: 'end' },
            block: { kind: 'spacer' }
          }
        ]
      })
    ).rejects.toThrow('VALIDATION_FAILED')
  })

  it('rejects spacer redo beside a video added after history preflight before writing', async () => {
    const { tx, journey, blocks } = fixture()
    const creation = await planJourneyEdit(tx, journey, {
      commands: [
        {
          type: 'block_add',
          key: 'spacer',
          cardId: 'card',
          placement: { position: 'end' },
          block: { kind: 'spacer' }
        }
      ]
    })
    const saved = await creation.execute()
    const entry = history(saved.changes)
    const undo = await planJourneyEdit(tx, journey, {
      entry,
      direction: 'undo'
    })
    await undo.execute()
    await planJourneyEdit(tx, journey, { entry, direction: 'redo' })
    tx.block.findMany.mockClear()
    blocks[2].deletedAt = new Date()
    blocks.push({
      ...emptyBlock('journey', 'VideoBlock', 'video'),
      parentBlockId: 'card',
      parentOrder: 0
    } as unknown as (typeof blocks)[number])
    const before = structuredClone(blocks)
    tx.block.update.mockClear()

    await expect(
      planJourneyEdit(tx, journey, { entry, direction: 'redo' })
    ).rejects.toMatchObject({ code: 'HISTORY_CONFLICT' })
    expect(blocks).toEqual(before)
    expect(tx.block.update).not.toHaveBeenCalled()
    expect(tx.block.findMany).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'reports no saved changes for unchanged commands, mixed batch: %s',
    async (mixed) => {
      const { tx, journey } = fixture()
      const commands: EditInput['commands'] = [
        { type: 'typography_set', blockId: 'text', content: 'Original' }
      ]
      if (mixed)
        commands.push({
          type: 'step_position_set',
          step: { id: 'step' },
          x: 0,
          y: 0
        })
      const plan = await planJourneyEdit(tx, journey, { commands })
      expect(await plan.execute()).toMatchObject({
        contentChanged: false,
        actionCount: 0,
        hasContentEffect: false,
        changes: [],
        receiptFields: { changedFields: [], idMap: {}, warnings: [] }
      })
    }
  )

  it('counts explicit icons while keeping generated defaults in the receipt and history', async () => {
    const { tx, journey, blocks } = fixture()
    const plan = await planJourneyEdit(tx, journey, {
      commands: [
        {
          type: 'block_add',
          key: 'button',
          cardId: 'card',
          placement: { position: 'end' },
          block: {
            kind: 'button',
            label: 'Continue',
            startIcon: { name: 'ArrowForwardRounded' }
          }
        }
      ]
    })
    const saved = await plan.execute()
    expect(saved.actionCount).toBe(2)
    const { idMap } = saved.receiptFields
    expect(blocks.find(({ id }) => id === idMap.button)).toMatchObject({
      label: 'Continue',
      startIconId: idMap['button.startIcon'],
      endIconId: idMap['button.endIcon']
    })
    expect(
      blocks.find(({ id }) => id === idMap['button.startIcon'])
    ).toMatchObject({ name: 'ArrowForwardRounded' })
    expect(
      blocks.find(({ id }) => id === idMap['button.endIcon'])
    ).toMatchObject({ name: null })
    const restored = await planJourneyEdit(tx, journey, {
      entry: history(saved.changes),
      direction: 'undo'
    })
    await restored.execute()
    expect(blocks.filter(({ deletedAt }) => deletedAt !== null)).toHaveLength(3)
    const redo = await planJourneyEdit(tx, journey, {
      entry: history(saved.changes),
      direction: 'redo'
    })
    await redo.execute()
    expect(blocks.filter(({ deletedAt }) => deletedAt === null)).toHaveLength(6)
  })

  it('counts explicit poll options and excludes an unchanged command in a mixed batch', async () => {
    const { tx, journey, blocks } = fixture()
    const plan = await planJourneyEdit(tx, journey, {
      commands: [
        { type: 'typography_set', blockId: 'text', content: 'Original' },
        {
          type: 'block_add',
          key: 'poll',
          card: { id: 'card' },
          placement: { position: 'end' },
          content: {
            kind: 'poll',
            options: [
              { key: 'yes', label: 'Yes' },
              { key: 'no', label: 'No' }
            ]
          }
        }
      ]
    })
    const saved = await plan.execute()
    expect(saved.actionCount).toBe(3)
    expect(
      saved.receiptFields.changedFields.some(
        ({ blockId }) => blockId === 'text'
      )
    ).toBe(false)
    expect(
      blocks.find(({ id }) => id === saved.receiptFields.idMap.yes)
    ).toMatchObject({
      label: 'Yes',
      parentBlockId: saved.receiptFields.idMap.poll
    })
    expect(
      blocks.find(({ id }) => id === saved.receiptFields.idMap.no)
    ).toMatchObject({
      label: 'No',
      parentBlockId: saved.receiptFields.idMap.poll
    })
  })

  it.each([false, true])(
    'rejects conflicting writes before executing any changes, mixed batch: %s',
    async (mixed) => {
      const { tx, journey, blocks } = fixture()
      const commands: EditInput['commands'] = [
        { type: 'typography_set', blockId: 'text', content: 'First' },
        { type: 'typography_set', blockId: 'text', content: 'Conflicting' }
      ]
      if (mixed)
        commands.push({
          type: 'step_position_set',
          step: { id: 'step' },
          x: 100,
          y: 100
        })
      await expect(planJourneyEdit(tx, journey, { commands })).rejects.toThrow(
        'VALIDATION_FAILED'
      )
      expect(blocks[2].content).toBe('Original')
      expect(tx.block.update).not.toHaveBeenCalled()
    }
  )

  it('rejects oversized polls without saving the valid part of a mixed batch', async () => {
    const { tx, journey, blocks } = fixture()
    await expect(
      planJourneyEdit(tx, journey, {
        commands: [
          { type: 'typography_set', blockId: 'text', content: 'Changed' },
          {
            type: 'block_add',
            key: 'poll',
            card: { id: 'card' },
            placement: { position: 'end' },
            content: {
              kind: 'poll',
              options: Array.from({ length: 13 }, (_, i) => ({
                key: `option_${i}`,
                label: `Option ${i}`
              }))
            }
          }
        ]
      })
    ).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' })
    expect(blocks).toHaveLength(3)
    expect(blocks[2].content).toBe('Original')
  })

  it('classifies history requirements through the same restoration planning interface', async () => {
    const { tx, journey } = fixture()
    const plan = await planJourneyEdit(
      tx,
      journey,
      {
        commands: [
          {
            type: 'card_chat_set',
            blockId: 'card',
            enabled: true,
            collapse: true
          }
        ]
      },
      { canEditChat: async () => true }
    )
    expect(plan.requiredFeatures).toEqual(['aiChatEditor'])
    const saved = await plan.execute()
    expect(
      await journeyHistoryRequirements(
        tx,
        journey,
        history(saved.changes).changes,
        'undo',
        { canEditChat: async () => true }
      )
    ).toEqual(['aiChatEditor'])
    await expect(
      planJourneyEdit(tx, journey, {
        entry: history(saved.changes),
        direction: 'undo'
      })
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
  })

  it('keeps retained malformed history unavailable', async () => {
    const { tx, journey } = fixture()
    await expect(
      planJourneyEdit(tx, journey, {
        entry: history([{ type: 'unknown_restore' }]),
        direction: 'undo'
      })
    ).rejects.toBeInstanceOf(JourneyPlanRejection)
  })

  it.each([
    {
      action: { kind: 'link', url: 'https://example.com' },
      fields: { url: 'https://example.com' }
    },
    {
      action: { kind: 'email', email: 'hello@example.com' },
      fields: { email: 'hello@example.com' }
    },
    {
      action: { kind: 'phone', phone: '+1234567890', countryCode: 'US' },
      fields: { phone: '+1234567890', countryCode: 'US' }
    },
    {
      action: { kind: 'chat', chatUrl: 'https://example.com/chat' },
      fields: { chatUrl: 'https://example.com/chat' }
    }
  ] as const)(
    'preserves manually positioned Cards and action-row clearance for existing and batched new $action.kind actions',
    async ({ action, fields }) => {
      const { tx, journey, blocks, actions } = fixture()
      Object.assign(blocks[0], { x: 13, y: 29 })
      for (let i = 0; i < 6; i++) {
        const id = `existing_button_${i}`
        blocks.push({
          ...blocks[2],
          id,
          typename: 'ButtonBlock',
          parentOrder: i + 1,
          content: null,
          label: `Button ${i}`
        })
        actions.push({
          ...emptyAction(id),
          parentStepId: 'step',
          ...fields
        } as unknown as Prisma.ActionGetPayload<Record<string, never>>)
      }
      const commands: EditInput['commands'] = []
      for (let i = 0; i < 3; i++) {
        commands.push({
          type: 'step_add',
          key: `step_${i}`,
          cardKey: `card_${i}`,
          placement: { position: 'end' },
          x: 13,
          content: Array.from({ length: 6 }, (_, j) => ({
            key: `button_${i}_${j}`,
            content: { kind: 'button', label: `Button ${j}` }
          }))
        })
        for (let j = 0; j < 6; j++)
          commands.push({
            type: 'action_set',
            block: { local: `button_${i}_${j}` },
            action
          })
      }
      const plan = await planJourneyEdit(tx, journey, { commands })
      const saved = await plan.execute()
      expect(blocks[0]).toMatchObject({ x: 13, y: 29 })
      for (let i = 0; i < 3; i++) {
        expect(
          blocks.find(({ id }) => id === saved.receiptFields.idMap[`step_${i}`])
        ).toMatchObject({ x: 13, y: 351 + 322 * i })
        expect(
          actions.find(
            ({ parentBlockId }) =>
              parentBlockId === saved.receiptFields.idMap[`button_${i}_0`]
          )
        ).toMatchObject(fields)
      }
      expect(saved.actionCount).toBe(39)
    }
  )

  it.each([false, true])(
    'saves repeated edits to one Block and restores their recorded order, mixed batch: %s',
    async (mixed) => {
      const { tx, journey, blocks } = fixture()
      const commands: EditInput['commands'] = [
        { type: 'typography_set', blockId: 'text', content: 'First' },
        { type: 'typography_set', blockId: 'text', color: '#123456' },
        { type: 'typography_set', blockId: 'text', align: 'center' }
      ]
      if (mixed)
        commands.push({
          type: 'step_position_set',
          step: { id: 'step' },
          x: 0,
          y: 0
        })
      const plan = await planJourneyEdit(tx, journey, { commands })
      expect(blocks[2].content).toBe('Original')
      const saved = await plan.execute()
      expect(saved).toMatchObject({
        contentChanged: true,
        actionCount: 3,
        receiptFields: {
          changedFields: [
            {
              blockId: 'text',
              fields: expect.arrayContaining([
                'content',
                'settings.color',
                'align'
              ])
            }
          ],
          idMap: {},
          warnings: []
        }
      })
      expect(blocks[2]).toMatchObject({
        content: 'First',
        align: 'center',
        settings: { color: '#123456' }
      })
      const entry = {
        id: 'history',
        operationId: 'operation',
        changes: JSON.parse(JSON.stringify(saved.changes)) as Prisma.JsonValue,
        undone: false,
        historyGeneration: 0,
        expiresAt: new Date('2027-01-01T00:00:00Z')
      }
      for (const direction of ['undo', 'redo'] as const) {
        const restoration = await planJourneyEdit(tx, journey, {
          entry,
          direction
        })
        expect(await restoration.execute()).toMatchObject({
          contentChanged: true,
          actionCount: 1
        })
        expect(blocks[2]).toMatchObject(
          direction === 'undo'
            ? { content: 'Original', align: null, settings: {} }
            : {
                content: 'First',
                align: 'center',
                settings: { color: '#123456' }
              }
        )
      }
    }
  )
})

function history(changes: unknown) {
  return {
    id: 'history',
    operationId: 'operation',
    changes: JSON.parse(JSON.stringify(changes)) as Prisma.JsonValue,
    undone: false,
    historyGeneration: 0,
    expiresAt: new Date('2027-01-01T00:00:00Z')
  }
}
