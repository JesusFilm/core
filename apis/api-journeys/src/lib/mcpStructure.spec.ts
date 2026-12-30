import { mockDeep } from 'vitest-mock-extended'

import { Prisma } from '@core/prisma/journeys/client'
import type { CardStarterCommand } from '@core/yoga/mcp/cardStarterContract'
import { editInput } from '@core/yoga/mcp/editContract'
import { type ReadyMedia, mediaSourceKey } from '@core/yoga/mcp/mediaContract'
import {
  ACTION_BUTTON_HEIGHT,
  CONNECTED_STEP_GAP,
  STEP_NODE_HEIGHT,
  STEP_NODE_WIDTH
} from '@core/yoga/mcp/stepNodeBounds'
import { stepNodeFallbackPositions } from '@core/yoga/mcp/stepNodeFallback'
import {
  findStepPosition,
  initializeMissingStepPositions
} from '@core/yoga/mcp/stepNodePlacement'
import type { ContentCreate } from '@core/yoga/mcp/structureContract'

import { type MediaProjection, validateMediaPlan } from './mcpMedia'
import { executeStructure, planStructure } from './mcpStructure'
import { planStructureHistory } from './mcpStructureHistory'
import {
  type ActionState,
  type BlockState,
  emptyAction,
  emptyBlock,
  idOf,
  requiredString
} from './mcpStructureState'

const journey = {
  id: 'journey',
  website: false,
  menuStepBlockId: null,
  socialNodeX: null,
  socialNodeY: null
}
const tx = mockDeep<Prisma.TransactionClient>()
function row(
  id: string,
  typename: string,
  parentBlockId: string | null,
  parentOrder: number | null,
  patch: Partial<BlockState> = {}
) {
  return {
    ...emptyBlock(journey.id, typename, id),
    parentBlockId,
    parentOrder,
    ...patch
  }
}
function readRows(blocks: BlockState[], actions: ActionState[] = []) {
  tx.block.findMany.mockResolvedValue(
    blocks.map((block) => ({
      ...block,
      deletedAt:
        typeof block.deletedAt === 'string' ? new Date(block.deletedAt) : null,
      updatedAt: new Date('2026-11-17T00:00:00Z'),
      action: actions.find((action) => action.parentBlockId === block.id)
        ? {
            ...actions.find((action) => action.parentBlockId === block.id)!,
            updatedAt: new Date('2026-11-17T00:00:00Z')
          }
        : null
    })) as unknown as Prisma.BlockGetPayload<{ include: { action: true } }>[]
  )
}
const end = { position: 'end' } as const
function base() {
  return [
    row('a', 'StepBlock', null, 0, { nextBlockId: 'b' }),
    row('ac', 'CardBlock', 'a', 0),
    row('text', 'TypographyBlock', 'ac', 0, {
      content: 'Human text',
      settings: { color: '#123456', tracking: 'original' }
    }),
    row('poll', 'RadioQuestionBlock', 'ac', 1),
    row('yes', 'RadioOptionBlock', 'poll', 0),
    row('no', 'RadioOptionBlock', 'poll', 1),
    row('b', 'StepBlock', null, 1, { nextBlockId: null }),
    row('bc', 'CardBlock', 'b', 0),
    row('button', 'ButtonBlock', 'bc', 0, {
      submitEnabled: false,
      startIconId: 'icon',
      endIconId: 'endicon'
    }),
    row('icon', 'IconBlock', 'button', null, { name: 'ArrowForwardRounded' }),
    row('endicon', 'IconBlock', 'button', null),
    row('c', 'StepBlock', null, 2),
    row('cc', 'CardBlock', 'c', 0)
  ]
}
function action(id: string, target: string): ActionState {
  return { ...emptyAction(id), blockId: target, parentStepId: 'a' }
}
type StructureCommands = Parameters<typeof planStructure>[2]

async function plan(commands: StructureCommands) {
  return planStructure(tx, journey, commands)
}

describe('owning structure planner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tx.block.findFirst.mockResolvedValue(null)
    readRows(base(), [action('yes', 'b'), action('no', 'c')])
  })

  describe('planned media settings', () => {
    beforeEach(() => {
      tx.block.findUnique.mockImplementation(
        ({ where }) =>
          Promise.resolve(
            base().find((block) => block.id === where.id)
          ) as never
      )
    })

    afterEach(() => tx.block.findUnique.mockReset())

    const source = { source: 'mux', videoId: 'video' } as const
    const media: MediaProjection = {
      website: false,
      languageId: '529',
      sources: new Map([
        [
          mediaSourceKey(source),
          {
            kind: 'video',
            source: 'mux',
            videoId: 'video',
            videoVariantLanguageId: null,
            title: 'Controlled video',
            description: null,
            image: null,
            duration: 60,
            subtitleLanguageIds: ['529', '21046'],
            subtitleStatus: 'ready'
          }
        ]
      ])
    }

    function videoCommands(
      subtitleLanguageId: string,
      languageFirst = true
    ): StructureCommands {
      const language: StructureCommands[number] = {
        type: 'journey_details_set',
        languageId: '21046'
      }
      const video: StructureCommands = [
        {
          type: 'block_add',
          key: 'video',
          card: { id: 'cc' },
          content: { kind: 'video' },
          placement: end
        },
        {
          type: 'video_source_set',
          block: { local: 'video' },
          source,
          settings: { showGeneratedSubtitles: true, subtitleLanguageId }
        }
      ]
      return languageFirst ? [language, ...video] : [...video, language]
    }

    it.each(
      [true, false].flatMap((languageFirst) =>
        ['529', '21046'].map((subtitle) => ({ languageFirst, subtitle }))
      )
    )(
      'checks caption $subtitle against the final language, language first: $languageFirst',
      async ({ subtitle, languageFirst }) => {
        const saving = planStructure(
          tx,
          { ...journey, languageId: '529' },
          videoCommands(subtitle, languageFirst),
          media
        )
        if (subtitle === '529') {
          await expect(saving).rejects.toThrow('VALIDATION_FAILED')
          return
        }
        const result = await saving
        expect(result.journeyPatch.languageId).toBe('21046')
        expect(
          result.blockWrites.find((write) => write.id === result.idMap.video)
            ?.create
        ).toMatchObject({ subtitleLanguageId: subtitle })
      }
    )

    it.each(['529', '21046'])(
      'checks caption %s against the planned language during final validation',
      async (subtitle) => {
        const result = await planStructure(
          tx,
          { ...journey, languageId: subtitle },
          videoCommands(subtitle).slice(1),
          { ...media, languageId: subtitle }
        )
        result.journeyPatch.languageId = '21046'
        tx.block.findMany.mockResolvedValue([])
        tx.journey.findMany.mockResolvedValue([])
        const validating = validateMediaPlan(tx, result, media, false)
        if (subtitle === '529') {
          await expect(validating).rejects.toThrow('VALIDATION_FAILED')
          return
        }
        await expect(validating).resolves.toBeUndefined()
      }
    )

    it.each([true, false])(
      'preserves source access checks with language first: %s',
      async (languageFirst) => {
        await expect(
          planStructure(
            tx,
            { ...journey, languageId: '529' },
            videoCommands('21046', languageFirst),
            { ...media, sources: new Map() }
          )
        ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
        expect(tx.block.create).not.toHaveBeenCalled()
        expect(tx.journey.update).not.toHaveBeenCalled()
      }
    )

    it.each(
      (['gesture', 'final'] as const).flatMap((pass) =>
        [true, false].flatMap((website) =>
          [true, false].map((appearanceFirst) => ({
            pass,
            website,
            appearanceFirst
          }))
        )
      )
    )(
      'checks video fit against planned website $website during $pass validation, appearance first: $appearanceFirst',
      async ({ pass, website, appearanceFirst }) => {
        const commands: StructureCommands = [
          { type: 'journey_appearance_set', website },
          ...videoCommands('21046').slice(1)
        ]
        const video = commands[2]
        if (video.type !== 'video_source_set') throw new Error('Expected video')
        video.settings = { objectFit: 'fill' }
        const saving = planStructure(
          tx,
          { ...journey, website: pass === 'gesture' ? !website : false },
          pass === 'gesture'
            ? appearanceFirst
              ? commands
              : [...commands.slice(1), commands[0]]
            : commands.slice(1),
          { ...media, website: pass === 'gesture' ? !website : false },
          undefined,
          undefined,
          { actorId: 'alice', check: async () => true }
        )
        if (pass === 'gesture') {
          if (website) await expect(saving).rejects.toThrow('VALIDATION_FAILED')
          else
            await expect(saving).resolves.toMatchObject({
              journeyPatch: { website: false }
            })
          return
        }
        const result = await saving
        result.journeyPatch.website = website
        tx.block.findMany.mockResolvedValue([])
        tx.journey.findMany.mockResolvedValue([])
        const validating = validateMediaPlan(
          tx,
          result,
          { ...media, website: !website },
          !website
        )
        if (website)
          await expect(validating).rejects.toThrow('VALIDATION_FAILED')
        else await expect(validating).resolves.toBeUndefined()
      }
    )

    it.each([true, false])(
      'preserves ordered logo authorization, appearance first: %s',
      async (appearanceFirst) => {
        const logoSource = { source: 'library', id: 'logo' } as const
        const appearance: StructureCommands[number] = {
          type: 'journey_appearance_set',
          website: true
        }
        const logo: StructureCommands[number] = {
          type: 'media_slot_set',
          target: { slot: 'logo' },
          media: { kind: 'image', source: logoSource }
        }
        const saving = planStructure(
          tx,
          journey,
          appearanceFirst ? [appearance, logo] : [logo, appearance],
          {
            ...media,
            sources: new Map([
              [
                mediaSourceKey(logoSource),
                {
                  kind: 'image',
                  src: 'https://imagedelivery.net/account/logo/public',
                  width: 800,
                  height: 600,
                  blurhash: 'trusted'
                }
              ]
            ])
          },
          undefined,
          undefined,
          { actorId: 'alice', check: async () => true }
        )
        if (appearanceFirst) {
          await expect(saving).resolves.toMatchObject({
            journeyPatch: {
              website: true,
              logoImageBlockId: expect.any(String)
            },
            requiredFeatures: ['websiteMode']
          })
          return
        }
        await expect(saving).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
        expect(tx.block.create).not.toHaveBeenCalled()
        expect(tx.journey.update).not.toHaveBeenCalled()
      }
    )
  })

  it.each([
    'block_add',
    'step_add',
    'block_duplicate',
    'step_duplicate'
  ] as const)(
    'dispatches %s placement once after registering its anchor',
    async (type) => {
      const placement = vi.fn(() => end)
      const command =
        type === 'block_add'
          ? {
              type,
              key: 'new',
              card: { id: 'ac' },
              content: { kind: 'typography' as const, content: 'New text' },
              get placement() {
                return placement()
              }
            }
          : type === 'step_add'
            ? {
                type,
                key: 'new',
                cardKey: 'new_card',
                connection: { predecessor: { id: 'c' }, successor: null },
                get placement() {
                  return placement()
                }
              }
            : {
                type,
                key: 'new',
                source: { id: type === 'step_duplicate' ? 'b' : 'text' },
                get placement() {
                  return placement()
                }
              }
      const result = await plan([command])
      expect(
        result.blockWrites.some((write) => write.id === result.idMap.new)
      ).toBe(true)
      expect(placement).toHaveBeenCalledTimes(2)
    }
  )

  it.each([true, false])(
    'places forms before deriving one shared submit, explicit submit: %s',
    async (explicitSubmit) => {
      const response: StructureCommands[number] = {
        type: 'block_add',
        key: 'response',
        card: { id: 'cc' },
        content: { kind: 'response' },
        placement: { position: 'before', anchor: { local: 'tail' } }
      }
      const tail: StructureCommands[number] = {
        type: 'block_add',
        key: 'tail',
        card: { id: 'cc' },
        content: explicitSubmit
          ? { kind: 'button', label: 'Send' }
          : { kind: 'typography', content: 'After the form' },
        placement: end
      }
      const result = await plan([response, tail])
      const content = result.blockWrites
        .flatMap((write) => write.create ?? [])
        .filter((row) => row.parentBlockId === 'cc')
        .sort((a, b) => Number(a.parentOrder) - Number(b.parentOrder))
      expect(content.map((row) => row.id)).toEqual([
        result.idMap.response,
        result.idMap.tail,
        ...(explicitSubmit ? [] : [result.idMap['response.submit']])
      ])
      expect(
        content.filter(
          (row) => row.typename === 'ButtonBlock' && row.submitEnabled === true
        )
      ).toHaveLength(1)
    }
  )

  it.each(['phone', 'sms'] as const)(
    'rejects invalid %s destinations before writing any part of a batch',
    async (kind) => {
      for (const destination of [
        { phone: '+1555555555555555', countryCode: 'US' },
        { phone: '+15555555555', countryCode: 'ZZ' }
      ]) {
        await expect(
          plan([
            { type: 'typography_set', blockId: 'text', content: 'Batch edit' },
            {
              type: 'action_set',
              block: { id: 'button' },
              action: { kind, ...destination }
            }
          ]).then((result) => executeStructure(tx, result))
        ).rejects.toThrow('VALIDATION_FAILED')
        expect(tx.block.update).not.toHaveBeenCalled()
        expect(tx.action.upsert).not.toHaveBeenCalled()
        expect((await plan([])).blockWrites).toEqual([])
      }
    }
  )

  it.each(['phone', 'sms'] as const)(
    'saves valid %s destinations and preserves display formatting and action metadata',
    async (kind) => {
      const prior = {
        ...emptyAction('button'),
        phone: '+15555555555',
        countryCode: 'US',
        contactAction: 'text',
        gtmEventName: 'phone-click',
        customizable: true,
        parentStepId: 'b'
      }
      readRows(base(), [prior])
      for (const [phone, countryCode, expectedPhone] of [
        ['+123', 'US', '+123'],
        ['+123456789012345', 'US', '+123456789012345'],
        ['+1 (555) 555-5555', 'US', '+1 (555) 555-5555'],
        ['555 (555)-5555', 'US', '+1555 (555)-5555'],
        ['1234567890123', 'GB', '+441234567890123'],
        ['+1 (268) 555-5555', 'AG', '+1 (268) 555-5555']
      ]) {
        const result = await plan([
          {
            type: 'action_set',
            block: { id: 'button' },
            action: { kind, phone, countryCode }
          }
        ])
        await executeStructure(tx, result)
        expect(tx.action.upsert).toHaveBeenLastCalledWith({
          where: { parentBlockId: 'button' },
          create: expect.objectContaining({
            phone: expectedPhone,
            countryCode,
            contactAction: kind === 'sms' ? 'text' : 'call',
            gtmEventName: 'phone-click',
            customizable: true
          }),
          update: expect.objectContaining({ phone: expectedPhone })
        })
        expect({
          ...prior,
          ...tx.action.upsert.mock.lastCall![0].update
        }).toMatchObject({
          phone: expectedPhone,
          countryCode,
          contactAction: kind === 'sms' ? 'text' : 'call'
        })
      }
    }
  )

  it('preserves legacy phone actions while saving unrelated edits', async () => {
    readRows(base(), [
      {
        ...emptyAction('button'),
        phone: '+1555555555555555',
        countryCode: 'ZZ',
        contactAction: 'text',
        parentStepId: 'b'
      }
    ])
    const result = await plan([
      { type: 'typography_set', blockId: 'text', content: 'Unrelated edit' }
    ])
    await executeStructure(tx, result)
    expect(tx.block.update).toHaveBeenCalledWith({
      where: { id: 'text' },
      data: expect.objectContaining({ content: 'Unrelated edit' })
    })
    expect(tx.action.upsert).not.toHaveBeenCalled()
    expect(tx.action.deleteMany).not.toHaveBeenCalled()
  })

  it.each(['block_duplicate', 'step_duplicate'] as const)(
    'rejects new invalid phone actions created through %s',
    async (type) => {
      readRows(base(), [
        {
          ...emptyAction('button'),
          phone: '+1555555555555555',
          countryCode: 'ZZ',
          contactAction: 'text',
          parentStepId: 'b'
        }
      ])
      await expect(
        plan([
          { type: 'typography_set', blockId: 'text', content: 'Batch edit' },
          {
            type,
            source: { id: type === 'block_duplicate' ? 'button' : 'b' },
            key: 'copy',
            placement: end
          }
        ]).then((result) => executeStructure(tx, result))
      ).rejects.toThrow('VALIDATION_FAILED')
      expect(tx.block.update).not.toHaveBeenCalled()
      expect(tx.block.create).not.toHaveBeenCalled()
      expect(tx.action.upsert).not.toHaveBeenCalled()
    }
  )

  it.each(['phone', 'sms', 'none'] as const)(
    'allows replacing a copied legacy destination with %s in the same batch',
    async (kind) => {
      readRows(base(), [
        {
          ...emptyAction('button'),
          phone: '+1555555555555555',
          countryCode: 'ZZ',
          contactAction: 'text',
          parentStepId: 'b'
        }
      ])
      const result = await plan([
        {
          type: 'block_duplicate',
          source: { id: 'button' },
          key: 'copy',
          placement: end
        },
        {
          type: 'action_set',
          block: { local: 'copy' },
          action:
            kind === 'none'
              ? { kind }
              : { kind, phone: '+123', countryCode: 'US' }
        }
      ])
      await executeStructure(tx, result)
      if (kind === 'none') {
        expect(tx.action.upsert).not.toHaveBeenCalled()
        return
      }
      expect(tx.action.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { parentBlockId: result.idMap.copy },
          create: expect.objectContaining({
            phone: '+123',
            countryCode: 'US',
            contactAction: kind === 'sms' ? 'text' : 'call'
          })
        })
      )
    }
  )

  describe('poll option limit', () => {
    const options = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        key: `choice_${index}`,
        label: `Choice ${index + 1}`
      }))

    async function save(commands: StructureCommands) {
      const input = editInput.parse({
        journeyId: journey.id,
        expectedRevision: '0',
        idempotencyKey: 'poll-option-limit-edit',
        commands
      })
      const result = await plan(input.commands)
      await executeStructure(tx, result)
      return result
    }

    async function rejectBeforeWrites(saving: Promise<unknown>) {
      await expect(saving).rejects.toThrow('LIMIT_EXCEEDED')
      expect(tx.block.create).not.toHaveBeenCalled()
      expect(tx.block.update).not.toHaveBeenCalled()
      expect(tx.action.upsert).not.toHaveBeenCalled()
      expect((await plan([])).blockWrites).toEqual([])
    }

    const fixture = (count: number) => [
      ...base().filter(({ parentBlockId }) => parentBlockId !== 'poll'),
      ...options(count).map(({ key, label }, index) =>
        row(key, 'RadioOptionBlock', 'poll', index, { label })
      )
    ]

    it.each(
      ['block_add', 'step_add'].flatMap((path) =>
        [12, 13, 16].map((count) => ({ path, count }))
      )
    )(
      'creates $count initial poll options through $path or rejects before batch writes',
      async ({ path, count }) => {
        const saving = save([
          { type: 'typography_set', blockId: 'text', content: 'Batch edit' },
          ...(path === 'block_add'
            ? [
                {
                  type: 'block_add' as const,
                  key: 'new_poll',
                  card: { id: 'cc' },
                  placement: end,
                  content: { kind: 'poll' as const, options: options(count) }
                }
              ]
            : [
                {
                  type: 'step_add' as const,
                  key: 'new_step',
                  cardKey: 'new_card',
                  placement: end,
                  content: [
                    {
                      key: 'new_poll',
                      content: {
                        kind: 'poll' as const,
                        options: options(count)
                      }
                    }
                  ]
                }
              ])
        ])
        if (count > 12) {
          await rejectBeforeWrites(saving)
          return
        }
        const result = await saving
        expect(
          result.blockWrites.filter(
            ({ create }) => create?.parentBlockId === result.idMap.new_poll
          )
        ).toHaveLength(12)
        expect(tx.block.create).toHaveBeenCalledTimes(
          path === 'block_add' ? 13 : 15
        )
      }
    )

    it.each([
      { existing: 11, added: 1, accepted: true },
      { existing: 10, added: 2, accepted: true },
      { existing: 11, added: 2, accepted: false },
      { existing: 12, added: 1, accepted: false },
      { existing: 15, added: 1, accepted: false }
    ])(
      'adds $added options to $existing saved options, accepted: $accepted',
      async ({ existing, added, accepted }) => {
        readRows(fixture(existing))
        const saving = save([
          { type: 'typography_set', blockId: 'text', content: 'Batch edit' },
          ...Array.from({ length: added }, (_, index) => ({
            type: 'poll_option_add' as const,
            question: { id: 'poll' },
            key: `added_${index}`,
            label: `Added ${index + 1}`,
            placement: end
          }))
        ])
        if (!accepted) {
          await rejectBeforeWrites(saving)
          return
        }
        const result = await saving
        const created = result.blockWrites.filter(
          ({ create }) => create?.parentBlockId === 'poll'
        )
        expect(created).toHaveLength(added)
        expect(created.at(-1)?.create).toMatchObject({ parentOrder: 11 })
        expect(tx.block.create).toHaveBeenCalledTimes(added)
      }
    )

    it.each(['block_duplicate', 'step_duplicate'] as const)(
      'enforces the creation cap through %s without changing the source poll',
      async (type) => {
        for (const count of [12, 13]) {
          vi.clearAllMocks()
          readRows(fixture(count))
          const saving = save([
            {
              type,
              key: 'copy',
              source: { id: type === 'block_duplicate' ? 'poll' : 'a' },
              placement: end
            }
          ])
          if (count > 12) {
            await rejectBeforeWrites(saving)
            continue
          }
          const result = await saving
          expect(
            result.blockWrites.filter(
              ({ create }) => create?.typename === 'RadioOptionBlock'
            )
          ).toHaveLength(12)
          expect(result.blockWrites.some(({ id }) => id === 'poll')).toBe(false)
        }
      }
    )

    it.each([
      { existing: 11, copies: 1, accepted: true },
      { existing: 10, copies: 2, accepted: true },
      { existing: 11, copies: 2, accepted: false },
      { existing: 12, copies: 1, accepted: false },
      { existing: 15, copies: 1, accepted: false }
    ])(
      'duplicates $copies options in a poll with $existing options, accepted: $accepted',
      async ({ existing, copies, accepted }) => {
        readRows(fixture(existing))
        const saving = save(
          Array.from({ length: copies }, (_, index) => ({
            type: 'block_duplicate' as const,
            key: `copy_${index}`,
            source: { id: 'choice_0' },
            placement: end
          }))
        )
        if (!accepted) {
          await rejectBeforeWrites(saving)
          return
        }
        const result = await saving
        expect(
          result.blockWrites.filter(
            ({ create }) => create?.parentBlockId === 'poll'
          )
        ).toHaveLength(copies)
        expect(tx.block.create).toHaveBeenCalledTimes(copies)
      }
    )

    it('keeps all legacy options when editing labels, layout and order', async () => {
      const original = fixture(15)
      readRows(original)
      expect((await plan([])).blockWrites).toEqual([])
      const result = await save([
        { type: 'poll_set', block: { id: 'poll' }, gridView: true },
        {
          type: 'poll_option_set',
          block: { id: 'choice_14' },
          label: 'Last choice'
        },
        {
          type: 'options_reorder',
          question: { id: 'poll' },
          options: options(15)
            .map(({ key }) => ({ id: key }))
            .reverse()
        }
      ])
      expect(tx.block.create).not.toHaveBeenCalled()
      expect(result.blockWrites.some(({ patch }) => 'deletedAt' in patch)).toBe(
        false
      )
      expect(
        result.blockWrites.find(({ id }) => id === 'choice_14')?.patch
      ).toMatchObject({ label: 'Last choice', parentOrder: 0 })
      const projected = original.map((block) => ({
        ...block,
        ...result.blockWrites.find(({ id }) => id === block.id)?.patch
      }))
      expect(
        projected.filter(
          ({ parentBlockId, deletedAt }) =>
            parentBlockId === 'poll' && deletedAt === null
        )
      ).toHaveLength(15)
    })

    it.each([1, 3, 15])(
      'removes only the %s requested legacy options',
      async (count) => {
        readRows(fixture(15))
        const result = await save(
          options(count).map(({ key }) => ({
            type: 'poll_option_remove',
            block: { id: key }
          }))
        )
        expect(
          result.blockWrites.filter(({ patch }) => patch.deletedAt)
        ).toHaveLength(count)
        expect(tx.block.create).not.toHaveBeenCalled()
        expect(result.warnings).toEqual(
          count === 15
            ? ['An edited question has no options. Add options when ready.']
            : []
        )
      }
    )

    it('preserves empty polls and duplicate option labels', async () => {
      const empty = await save([
        {
          type: 'block_add',
          key: 'empty_poll',
          card: { id: 'cc' },
          placement: end,
          content: { kind: 'poll', options: [] }
        }
      ])
      expect(empty.warnings).toContain(
        'An edited question has no options. Add options when ready.'
      )
      const duplicateLabels = await save([
        {
          type: 'block_add',
          key: 'duplicate_labels',
          card: { id: 'cc' },
          placement: end,
          content: {
            kind: 'poll',
            options: options(12).map((option) => ({
              ...option,
              label: 'Same label'
            }))
          }
        }
      ])
      expect(
        duplicateLabels.blockWrites.filter(
          ({ create }) => create?.label === 'Same label'
        )
      ).toHaveLength(12)
    })

    it('preserves multiselect creation and its existing addition limit', async () => {
      const created = await save([
        {
          type: 'block_add',
          key: 'multiselect',
          card: { id: 'cc' },
          placement: end,
          content: { kind: 'multiselect', options: options(13) }
        }
      ])
      expect(
        created.blockWrites.filter(
          ({ create }) => create?.typename === 'MultiselectOptionBlock'
        )
      ).toHaveLength(13)
      vi.clearAllMocks()
      readRows(
        fixture(12).map((block) => ({
          ...block,
          typename:
            block.typename === 'RadioQuestionBlock'
              ? 'MultiselectBlock'
              : block.typename === 'RadioOptionBlock'
                ? 'MultiselectOptionBlock'
                : block.typename
        }))
      )
      await rejectBeforeWrites(
        save([
          {
            type: 'multiselect_option_add',
            question: { id: 'poll' },
            key: 'extra',
            label: 'Extra',
            placement: end
          }
        ])
      )
    })
  })

  describe('sole navigation Button defaults', () => {
    const navigate: StructureCommands[number] = {
      type: 'action_set',
      block: { id: 'button' },
      action: { kind: 'step', destination: { id: 'c' } }
    }
    const disconnect: StructureCommands[number] = {
      type: 'step_default_set',
      step: { id: 'b' },
      destination: null
    }

    it('creates a Button and persists its default and action in one edit', async () => {
      const result = await plan([
        {
          type: 'action_set',
          block: { local: 'continue' },
          action: { kind: 'step', destination: { local: 'target' } }
        },
        {
          type: 'step_add',
          key: 'source',
          cardKey: 'source_card',
          placement: end,
          content: [{ key: 'continue', content: { kind: 'button' } }]
        },
        {
          type: 'step_add',
          key: 'target',
          cardKey: 'target_card',
          placement: end
        }
      ])
      await executeStructure(tx, result)
      expect(tx.block.update).toHaveBeenCalledWith({
        where: { id: result.idMap.source },
        data: expect.objectContaining({ nextBlockId: result.idMap.target })
      })
      expect(tx.action.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { parentBlockId: result.idMap.continue },
          create: expect.objectContaining({ blockId: result.idMap.target })
        })
      )
    })

    it('infers a default when editing an existing destination', async () => {
      readRows(base(), [action('button', 'a')])
      const result = await plan([navigate])
      expect(result.blockWrites).toMatchObject([
        { id: 'b', patch: { nextBlockId: 'c' } }
      ])
      expect(result.actionWrites).toMatchObject([
        { id: 'button', value: { blockId: 'c', parentStepId: 'b' } }
      ])
    })

    it('infers a default when adding a Button to an existing Card', async () => {
      const result = await plan([
        {
          type: 'block_add',
          key: 'continue',
          card: { id: 'cc' },
          placement: end,
          content: { kind: 'button' }
        },
        {
          type: 'action_set',
          block: { local: 'continue' },
          action: { kind: 'step', destination: { id: 'b' } }
        }
      ])
      expect(result.blockWrites).toContainEqual({
        id: 'c',
        patch: { nextBlockId: 'b' }
      })
    })

    it('fills an empty default even when the requested action is already connected', async () => {
      readRows(base(), [{ ...action('button', 'c'), parentStepId: 'b' }])
      const result = await plan([navigate])
      expect(result.blockWrites).toEqual([
        { id: 'b', patch: { nextBlockId: 'c' } }
      ])
      expect(result.actionWrites).toEqual([])
    })

    it('preserves an existing default', async () => {
      readRows(
        base().map((block) =>
          block.id === 'b' ? { ...block, nextBlockId: 'a' } : block
        )
      )
      const result = await plan([navigate])
      expect(result.blockWrites).toEqual([])
    })

    it('preserves copying legacy nested Buttons outside the mounted action controls', async () => {
      readRows(
        [
          ...base().map((block) =>
            block.id === 'button' ? { ...block, parentBlockId: 'item' } : block
          ),
          row('grid', 'GridContainerBlock', 'bc', 0),
          row('item', 'GridItemBlock', 'grid', 0)
        ],
        [{ ...action('button', 'c'), parentStepId: 'b' }]
      )
      const result = await plan([
        {
          type: 'step_duplicate',
          source: { id: 'b' },
          key: 'copy',
          placement: end
        }
      ])
      expect(
        result.blockWrites.find((write) => write.id === result.idMap.copy)
          ?.create?.nextBlockId
      ).toBeNull()
    })

    it('does not count a background Video cover as another choice', async () => {
      readRows([
        ...base().map((block) =>
          block.id === 'bc' ? { ...block, coverBlockId: 'cover' } : block
        ),
        row('cover', 'VideoBlock', 'bc', null)
      ])
      const result = await plan([navigate])
      expect(result.blockWrites).toContainEqual({
        id: 'b',
        patch: { nextBlockId: 'c' }
      })
    })

    it.each([true, false])(
      'preserves explicit click-to-continue, default first: %s',
      async (defaultFirst) => {
        const result = await plan(
          defaultFirst ? [disconnect, navigate] : [navigate, disconnect]
        )
        expect(result.blockWrites).toEqual([])
        expect(result.actionWrites[0].value?.blockId).toBe('c')
      }
    )

    it('preserves an explicit route to a different Step', async () => {
      const result = await plan([
        navigate,
        { ...disconnect, destination: { id: 'a' } }
      ])
      expect(result.blockWrites).toMatchObject([
        { id: 'b', patch: { nextBlockId: 'a' } }
      ])
    })

    it('preserves explicit disconnect on a newly created Button card', async () => {
      const result = await plan([
        {
          type: 'step_add',
          key: 'source',
          cardKey: 'card',
          placement: end,
          content: [{ key: 'continue', content: { kind: 'button' } }]
        },
        {
          type: 'action_set',
          block: { local: 'continue' },
          action: { kind: 'step', destination: { id: 'c' } }
        },
        {
          type: 'step_default_set',
          step: { local: 'source' },
          destination: null
        }
      ])
      expect(
        result.blockWrites.find((write) => write.id === result.idMap.source)
          ?.create?.nextBlockId
      ).toBeNull()
    })

    it.each(['ButtonBlock', 'RadioOptionBlock', 'MultiselectOptionBlock'])(
      'leaves the default empty with another %s choice, even disconnected',
      async (typename) => {
        const parent = typename === 'ButtonBlock' ? 'bc' : 'question'
        readRows([
          ...base(),
          ...(parent === 'bc'
            ? []
            : [
                row(
                  'question',
                  typename === 'RadioOptionBlock'
                    ? 'RadioQuestionBlock'
                    : 'MultiselectBlock',
                  'bc',
                  1
                )
              ]),
          row('choice', typename, parent, 0)
        ])
        const result = await plan([navigate])
        expect(result.blockWrites.some((write) => write.id === 'b')).toBe(false)
      }
    )

    it.each([true, false])(
      'uses final choices after removing a second Button, removal first: %s',
      async (removeFirst) => {
        readRows([...base(), row('other', 'ButtonBlock', 'bc', 1)])
        const remove: StructureCommands[number] = {
          type: 'block_remove',
          block: { id: 'other' }
        }
        const result = await plan(
          removeFirst ? [remove, navigate] : [navigate, remove]
        )
        expect(result.blockWrites).toContainEqual(
          expect.objectContaining({ id: 'b', patch: { nextBlockId: 'c' } })
        )
      }
    )

    it('uses a later added branching choice before inferring a default', async () => {
      const result = await plan([
        navigate,
        {
          type: 'block_add',
          key: 'other',
          card: { id: 'bc' },
          placement: end,
          content: { kind: 'button' }
        }
      ])
      expect(result.blockWrites.some((write) => write.id === 'b')).toBe(false)
    })

    it('leaves untouched cards and removed Buttons unchanged', async () => {
      readRows(base(), [{ ...action('button', 'c'), parentStepId: 'b' }])
      for (const command of [
        { type: 'step_position_set', step: { id: 'c' }, x: 1, y: 2 },
        { type: 'block_remove', block: { id: 'button' } }
      ] satisfies StructureCommands) {
        const result = await plan([command])
        expect(result.blockWrites.some((write) => write.id === 'b')).toBe(false)
      }
    })

    it.each([
      { kind: 'none' },
      { kind: 'link', url: 'https://example.com' },
      { kind: 'email', email: 'hello@example.com' },
      { kind: 'step', destination: { id: 'b' } }
    ] as const)(
      'does not infer from $kind actions without a different Step destination',
      async (actionValue) => {
        const result = await plan([
          { type: 'action_set', block: { id: 'button' }, action: actionValue }
        ])
        expect(result.blockWrites).toEqual([])
      }
    )

    it.each(['missing', 'text'])(
      'rejects invalid or inaccessible destination %s',
      async (id) => {
        await expect(
          plan([
            {
              type: 'action_set',
              block: { id: 'button' },
              action: { kind: 'step', destination: { id } }
            }
          ])
        ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      }
    )

    it('rejects a destination removed later in the batch', async () => {
      await expect(
        plan([navigate, { type: 'step_remove', step: { id: 'c' } }])
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    })

    it('restores the default with undo and redo and makes repeated edits a no-op', async () => {
      const result = await plan([navigate])
      const saved = base().map((block) =>
        block.id === 'b' ? { ...block, nextBlockId: 'c' } : block
      )
      readRows(saved, [{ ...action('button', 'c'), parentStepId: 'b' }])
      const undo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'undo'
      )
      expect(undo.blockWrites).toMatchObject([
        { id: 'b', patch: { nextBlockId: null } }
      ])
      expect(undo.actionWrites).toMatchObject([{ id: 'button', value: null }])
      const repeated = await plan([navigate])
      expect(repeated.changes).toEqual([])
      readRows(base())
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(redo.blockWrites).toMatchObject([
        { id: 'b', patch: { nextBlockId: 'c' } }
      ])
      expect(redo.actionWrites).toMatchObject([
        { id: 'button', value: { blockId: 'c' } }
      ])
      readRows(
        saved.map((block) =>
          block.id === 'b' ? { ...block, nextBlockId: 'a' } : block
        ),
        [{ ...action('button', 'c'), parentStepId: 'b' }]
      )
      await expect(
        planStructureHistory(tx, journey, result.changes, 'undo')
      ).rejects.toThrow('HISTORY_CONFLICT')
    })
  })

  describe('foreground video Cards', () => {
    it.each([undefined, true, false])(
      'creates a video-only Card with fullscreen %s',
      async (fullscreen) => {
        const result = await plan([
          {
            type: 'step_add',
            key: 'new',
            cardKey: 'card',
            placement: end,
            card: fullscreen === undefined ? undefined : { fullscreen },
            content: [{ key: 'video', content: { kind: 'video' } }]
          }
        ])
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.card)?.create
        ).toMatchObject({ fullscreen: fullscreen ?? true })
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.video)?.create
        ).toMatchObject({ typename: 'VideoBlock' })
      }
    )

    it.each([true, false])(
      'adds a video to an empty Contained Card with the layout command first: %s',
      async (layoutFirst) => {
        readRows(
          base().map((block) =>
            block.id === 'cc' ? { ...block, fullscreen: false } : block
          )
        )
        const layout = {
          type: 'card_set' as const,
          blockId: 'cc',
          fullscreen: true
        }
        const add = {
          type: 'block_add' as const,
          key: 'video',
          card: { id: 'cc' },
          placement: end,
          content: { kind: 'video' as const }
        }
        const contained = await plan([add])
        expect(
          contained.blockWrites.find(({ id }) => id === contained.idMap.video)
            ?.create
        ).toMatchObject({ typename: 'VideoBlock' })
        expect(contained.blockWrites.some(({ id }) => id === 'cc')).toBe(false)
        const expanded = await plan(layoutFirst ? [layout, add] : [add, layout])
        expect(
          expanded.blockWrites.find(({ id }) => id === 'cc')?.patch
        ).toMatchObject({ fullscreen: true })
      }
    )

    const videoRows = () => [
      row('a', 'StepBlock', null, 0, { nextBlockId: 'b' }),
      row('ac', 'CardBlock', 'a', 0),
      row('video', 'VideoBlock', 'ac', 0),
      row('b', 'StepBlock', null, 1),
      row('bc', 'CardBlock', 'b', 0),
      row('c', 'StepBlock', null, 2),
      row('cc', 'CardBlock', 'c', 0)
    ]
    const siblingContent: ContentCreate[] = [
      { kind: 'typography' },
      { kind: 'button' },
      { kind: 'image' },
      { kind: 'spacer' },
      { kind: 'video' },
      { kind: 'response' },
      { kind: 'poll', options: [{ key: 'yes', label: 'Yes' }] },
      {
        kind: 'multiselect',
        options: [
          { key: 'yes', label: 'Yes' },
          { key: 'no', label: 'No' }
        ]
      }
    ]

    it.each(siblingContent)(
      'rejects $kind before or after a video in step_add and block_add batches',
      async (content) => {
        for (const videoFirst of [true, false]) {
          const video = {
            key: 'new_video',
            content: { kind: 'video' as const }
          }
          const sibling = { key: 'sibling', content }
          const children = videoFirst ? [video, sibling] : [sibling, video]
          await expect(
            plan([
              {
                type: 'step_add',
                key: 'new',
                cardKey: 'card',
                placement: end,
                content: children
              }
            ])
          ).rejects.toThrow('VALIDATION_FAILED')
          await expect(
            plan(
              children.map((child) => ({
                type: 'block_add' as const,
                ...child,
                card: { id: 'cc' },
                placement: end
              }))
            )
          ).rejects.toThrow('VALIDATION_FAILED')
        }
      }
    )

    it.each(siblingContent)(
      'rejects adding $kind to an existing foreground video',
      async (content) => {
        readRows(videoRows())
        await expect(
          plan([
            {
              type: 'block_add',
              key: 'sibling',
              card: { id: 'ac' },
              placement: end,
              content
            }
          ])
        ).rejects.toThrow('VALIDATION_FAILED')
      }
    )

    it.each([true, false])(
      'rejects legacy content alongside a video created in the same structural save, video command first: %s',
      async (videoFirst) => {
        const video = {
          type: 'block_add' as const,
          key: 'video',
          card: { id: 'cc' },
          placement: end,
          content: { kind: 'video' as const }
        }
        const text = {
          type: 'block_add' as const,
          key: 'text',
          cardId: 'cc',
          placement: end,
          block: { kind: 'typography' as const, content: 'Supporting copy' }
        }
        await expect(
          plan(videoFirst ? [video, text] : [text, video])
        ).rejects.toThrow('VALIDATION_FAILED')
        expect(tx.block.create).not.toHaveBeenCalled()
        expect(tx.block.update).not.toHaveBeenCalled()
      }
    )

    it('rejects adding a video to populated Cards and copying mixed Steps or their siblings', async () => {
      await expect(
        plan([
          {
            type: 'block_add',
            key: 'video',
            card: { id: 'ac' },
            placement: end,
            content: { kind: 'video' }
          }
        ])
      ).rejects.toThrow('VALIDATION_FAILED')
      readRows([...videoRows(), row('text', 'TypographyBlock', 'ac', 1)])
      await expect(
        plan([
          {
            type: 'block_duplicate',
            key: 'copy',
            source: { id: 'text' },
            placement: { position: 'after', anchor: { id: 'video' } }
          }
        ])
      ).rejects.toThrow('VALIDATION_FAILED')
      await expect(
        plan([
          {
            type: 'step_duplicate',
            key: 'copy',
            source: { id: 'a' },
            placement: end
          }
        ])
      ).rejects.toThrow('VALIDATION_FAILED')
    })

    it('allows unrelated legacy edits, partial repair and a final video-only repair', async () => {
      const legacy = [
        ...videoRows(),
        row('text', 'TypographyBlock', 'ac', 1),
        row('spacer', 'SpacerBlock', 'ac', 2)
      ]
      readRows(legacy)
      const unrelated = await plan([
        { type: 'step_position_set', step: { id: 'c' }, x: 1, y: 2 }
      ])
      expect(unrelated.blockWrites.map(({ id }) => id)).toEqual(['c'])
      expect(unrelated.actionWrites).toEqual([])
      const partial = await plan([
        { type: 'block_remove', block: { id: 'spacer' } }
      ])
      expect(
        partial.blockWrites.find(({ id }) => id === 'spacer')?.patch.deletedAt
      ).toEqual(expect.any(String))
      const repaired = await plan([
        { type: 'block_remove', block: { id: 'spacer' } },
        { type: 'block_remove', block: { id: 'text' } }
      ])
      expect(repaired.blockWrites.some(({ id }) => id === 'video')).toBe(false)
    })

    it.each([true, false])(
      'validates the final graph when replacing legacy content, remove first: %s',
      async (removeFirst) => {
        const blocks = [
          row('a', 'StepBlock', null, 0),
          row('ac', 'CardBlock', 'a', 0),
          row('text', 'TypographyBlock', 'ac', 0)
        ]
        readRows(blocks)
        const add = {
          type: 'block_add' as const,
          key: 'video',
          card: { id: 'ac' },
          placement: end,
          content: { kind: 'video' as const }
        }
        const remove = { type: 'block_remove' as const, block: { id: 'text' } }
        const result = await plan(removeFirst ? [remove, add] : [add, remove])
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.video)?.create
            ?.typename
        ).toBe('VideoBlock')
      }
    )

    it('allows cover videos alongside text, foreground videos with covers, posters and triggers', async () => {
      readRows([
        ...videoRows().map((block) =>
          block.id === 'ac' ? { ...block, coverBlockId: 'cover' } : block
        ),
        row('cover', 'ImageBlock', 'ac', null),
        row('poster', 'ImageBlock', 'video', null),
        row('trigger', 'VideoTriggerBlock', 'video', 0)
      ])
      const linked = await plan([
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      expect(linked.actionWrites.map(({ id }) => id)).toEqual(['video'])
      readRows([
        ...videoRows()
          .filter((block) => block.id !== 'video')
          .map((block) =>
            block.id === 'ac' ? { ...block, coverBlockId: 'cover' } : block
          ),
        row('cover', 'VideoBlock', 'ac', null)
      ])
      const result = await plan([
        {
          type: 'block_add',
          key: 'text',
          card: { id: 'ac' },
          placement: end,
          content: { kind: 'typography' }
        },
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      expect(result.actionWrites).toEqual([])
    })

    it('preserves the Expanded layout guard for cover videos', async () => {
      readRows([
        ...videoRows()
          .filter((block) => block.id !== 'video')
          .map((block) =>
            block.id === 'ac'
              ? { ...block, fullscreen: false, coverBlockId: 'cover' }
              : block
          ),
        row('cover', 'VideoBlock', 'ac', null)
      ])
      await expect(
        plan([{ type: 'card_set', blockId: 'ac', fullscreen: true }])
      ).rejects.toThrow('VALIDATION_FAILED')
    })

    it('resolves forward Steps and videos created and linked in one batch', async () => {
      const result = await plan([
        {
          type: 'step_default_set',
          step: { local: 'first' },
          destination: { local: 'second' }
        },
        {
          type: 'step_add',
          key: 'first',
          cardKey: 'first_card',
          placement: end,
          content: [{ key: 'video', content: { kind: 'video' } }]
        },
        {
          type: 'step_add',
          key: 'second',
          cardKey: 'second_card',
          placement: end
        }
      ])
      expect(result.actionWrites).toMatchObject([
        {
          id: result.idMap.video,
          value: {
            blockId: result.idMap.second,
            parentStepId: result.idMap.first
          }
        }
      ])
    })

    it('defaults a retained video when a later save establishes a successor', async () => {
      readRows(
        videoRows().map((block) =>
          block.id === 'a' ? { ...block, nextBlockId: null } : block
        )
      )
      const result = await plan([
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      expect(result.actionWrites).toMatchObject([
        { id: 'video', value: { blockId: 'b', parentStepId: 'a' } }
      ])
    })

    it('defaults the predecessor video when inserting a connected Step', async () => {
      readRows(
        videoRows().map((block) =>
          block.id === 'a' ? { ...block, nextBlockId: null } : block
        )
      )
      const result = await plan([
        {
          type: 'step_add',
          key: 'next',
          cardKey: 'next_card',
          placement: { position: 'after', anchor: { id: 'a' } }
        }
      ])
      expect(result.actionWrites).toMatchObject([
        {
          id: 'video',
          value: { blockId: result.idMap.next, parentStepId: 'a' }
        }
      ])
    })

    it.each(['none', 'step', 'link'] as const)(
      'preserves an explicit %s action in either command order',
      async (kind) => {
        readRows(videoRows())
        const choice =
          kind === 'none'
            ? { kind }
            : kind === 'step'
              ? { kind, destination: { id: 'c' } }
              : { kind, url: 'https://example.com' }
        const explicit = {
          type: 'action_set' as const,
          block: { id: 'video' },
          action: choice
        }
        const link = {
          type: 'step_default_set' as const,
          step: { id: 'a' },
          destination: { id: 'b' }
        }
        for (const commands of [
          [explicit, link],
          [link, explicit]
        ]) {
          const result = await plan(commands)
          expect(result.actionWrites).toMatchObject(
            kind === 'none'
              ? []
              : [
                  {
                    id: 'video',
                    value:
                      kind === 'step'
                        ? { blockId: 'c' }
                        : { url: 'https://example.com', blockId: null }
                  }
                ]
          )
        }
      }
    )

    it('preserves existing authored actions and leaves videos without successors unset', async () => {
      readRows(videoRows(), [action('video', 'c')])
      const result = await plan([
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      expect(result.actionWrites).toEqual([])
      readRows(
        videoRows().map((block) =>
          block.id === 'a' ? { ...block, nextBlockId: null } : block
        )
      )
      const unlinked = await plan([
        { type: 'step_position_set', step: { id: 'a' }, x: 1, y: 2 }
      ])
      expect(unlinked.actionWrites).toEqual([])
      const newVideo = await plan([
        {
          type: 'block_add',
          key: 'video',
          card: { id: 'bc' },
          placement: end,
          content: { kind: 'video' }
        }
      ])
      expect(newVideo.actionWrites).toEqual([])
    })

    it.each(['foreign', 'deleted'] as const)(
      'rejects a derived action with a %s destination',
      async (target) => {
        readRows([
          ...videoRows()
            .filter((block) => block.id !== 'video')
            .map((block) =>
              block.id === 'a' ? { ...block, nextBlockId: target } : block
            ),
          ...(target === 'deleted'
            ? [
                row('deleted', 'StepBlock', null, 3, {
                  deletedAt: '2026-12-01T00:00:00Z'
                })
              ]
            : [])
        ])
        await expect(
          plan([
            {
              type: 'block_add',
              key: 'video',
              card: { id: 'ac' },
              placement: end,
              content: { kind: 'video' }
            }
          ])
        ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
      }
    )

    it('records derived navigation in history and refuses undo over a newer human action', async () => {
      const blocks = videoRows().map((block) =>
        block.id === 'a' ? { ...block, nextBlockId: null } : block
      )
      readRows(blocks)
      const result = await plan([
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      const current = videoRows()
      readRows(current, [action('video', 'b')])
      const undo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'undo'
      )
      expect(undo.actionWrites).toMatchObject([{ id: 'video', value: null }])
      readRows(blocks)
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(redo.actionWrites).toMatchObject([
        { id: 'video', value: { blockId: 'b', parentStepId: 'a' } }
      ])
      readRows(current, [action('video', 'c')])
      await expect(
        planStructureHistory(tx, journey, result.changes, 'undo')
      ).rejects.toThrow('HISTORY_CONFLICT')
    })

    it('preserves an explicit clear on a new video with a same-batch successor', async () => {
      const result = await plan([
        {
          type: 'action_set',
          block: { local: 'video' },
          action: { kind: 'none' }
        },
        {
          type: 'step_add',
          key: 'new',
          cardKey: 'card',
          placement: end,
          content: [{ key: 'video', content: { kind: 'video' } }]
        },
        {
          type: 'step_default_set',
          step: { local: 'new' },
          destination: { id: 'b' }
        }
      ])
      expect(result.actionWrites).toEqual([])
    })

    it('does not change the action or create history effects when an established default is repeated', async () => {
      readRows(videoRows(), [action('video', 'b')])
      const result = await plan([
        {
          type: 'step_default_set',
          step: { id: 'a' },
          destination: { id: 'b' }
        }
      ])
      expect(result.actionWrites).toEqual([])
      expect(result.changes).toEqual([])
    })

    it.each([undefined, true, false])(
      'attaches a trimmed ready source and defaults its end navigation with fullscreen %s',
      async (fullscreen) => {
        const source = {
          source: 'internal',
          videoId: 'film',
          languageId: '529'
        } as const
        const result = await planStructure(
          tx,
          journey,
          [
            {
              type: 'step_add',
              key: 'new',
              cardKey: 'card',
              placement: end,
              card: fullscreen === undefined ? undefined : { fullscreen },
              content: [{ key: 'video', content: { kind: 'video' } }]
            },
            {
              type: 'video_source_set',
              block: { local: 'video' },
              source,
              settings: { startAt: 10, endAt: 15 }
            },
            {
              type: 'step_default_set',
              step: { local: 'new' },
              destination: { id: 'b' }
            }
          ],
          {
            website: false,
            sources: new Map([
              [
                mediaSourceKey(source),
                {
                  kind: 'video',
                  source: 'internal',
                  videoId: 'film',
                  videoVariantLanguageId: '529',
                  title: 'Fixture',
                  description: null,
                  image: null,
                  duration: 60,
                  subtitleLanguageIds: [],
                  subtitleStatus: 'ready'
                }
              ]
            ])
          }
        )
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.video)?.create
        ).toMatchObject({ videoId: 'film', startAt: 10, endAt: 15 })
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.card)?.create
        ).toMatchObject({ fullscreen: fullscreen ?? true })
        expect(result.actionWrites).toMatchObject([
          {
            id: result.idMap.video,
            value: { blockId: 'b', parentStepId: result.idMap.new }
          }
        ])
      }
    )

    it('defaults a new foreground video to the existing Step successor', async () => {
      readRows([
        row('a', 'StepBlock', null, 0, { nextBlockId: 'b' }),
        row('ac', 'CardBlock', 'a', 0),
        row('b', 'StepBlock', null, 1),
        row('bc', 'CardBlock', 'b', 0)
      ])
      const result = await plan([
        {
          type: 'block_add',
          key: 'video',
          card: { id: 'ac' },
          placement: end,
          content: { kind: 'video' }
        }
      ])
      expect(result.actionWrites).toMatchObject([
        { id: result.idMap.video, value: { blockId: 'b', parentStepId: 'a' } }
      ])
    })
  })

  it.each([1, 3, 6])(
    'requires 41 px clearance below a non-overlapping node with %s action rows',
    (actionRows) => {
      const height = 119 + actionRows * 27
      expect(
        findStepPosition({ x: 0, y: height + 1 }, { x: false, y: false }, 152, [
          { x: 0, y: 0, height }
        ])
      ).toEqual({ x: 0, y: height + 41 })
    }
  )

  it('uses both rendered widths when preserving the vertical axis during collision placement', () => {
    expect(
      findStepPosition(
        { x: 257, y: 0 },
        { x: false, y: true },
        STEP_NODE_HEIGHT,
        [{ x: 0, y: 0, width: 516, height: STEP_NODE_HEIGHT }],
        516
      )
    ).toEqual({ x: 557, y: 0 })
    expect(
      findStepPosition(
        { x: 0, y: 0 },
        { x: true, y: false },
        STEP_NODE_HEIGHT,
        [{ x: 400, y: 0, height: STEP_NODE_HEIGHT }],
        516
      )
    ).toEqual({ x: 0, y: STEP_NODE_HEIGHT + CONNECTED_STEP_GAP })
  })

  describe('new Step placement bounds', () => {
    const add = (extra: Record<string, unknown> = {}) =>
      editInput.parse({
        journeyId: journey.id,
        expectedRevision: '1',
        idempotencyKey: '53e8ac4b-facd-4597-a300-a100b787ba09',
        commands: [
          {
            type: 'step_add',
            key: 'new',
            cardKey: 'new_card',
            placement: { position: 'after', anchor: { id: 'c' } },
            ...extra
          }
        ]
      }).commands

    it.each([
      { x: null, y: -8, expectedX: 257, expectedY: -8 },
      { x: null, y: null, expectedX: 0, expectedY: 152 },
      { x: 0, y: null, expectedX: 0, expectedY: 152 }
    ])(
      'pins an unset predecessor at its collision-free Admin position: $x, $y',
      async ({ x, y, expectedX, expectedY }) => {
        readRows([
          row('c', 'StepBlock', null, 0, { x, y }),
          row('cc', 'CardBlock', 'c', 0),
          row('obstacle', 'StepBlock', null, 1, { x: 0, y: -8 }),
          row('oc', 'CardBlock', 'obstacle', 0)
        ])
        const result = await plan(add())
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.new)?.create
        ).toMatchObject({ x: expectedX + 257, y: expectedY })
        expect(result.blockWrites.find(({ id }) => id === 'c')?.patch).toEqual({
          ...(x === null ? { x: expectedX } : {}),
          ...(y === null ? { y: expectedY } : {}),
          nextBlockId: result.idMap.new
        })
        expect(
          result.blockWrites.find(({ id }) => id === 'obstacle')?.patch
        ).toEqual({ parentOrder: 2 })
      }
    )

    it('keeps Step-only fallback spacing for an ordinary add after an unset anchor with an upstream Link', async () => {
      readRows(
        [
          row('a', 'StepBlock', null, 0, { nextBlockId: 'c', x: 0, y: -8 }),
          row('ac', 'CardBlock', 'a', 0),
          row('link', 'ButtonBlock', 'ac', 0, { submitEnabled: false }),
          row('c', 'StepBlock', null, 1),
          row('cc', 'CardBlock', 'c', 0)
        ],
        [
          {
            ...emptyAction('link'),
            parentStepId: 'a',
            url: 'https://example.com'
          }
        ]
      )
      const result = await plan(add())
      await executeStructure(tx, result)
      expect(result.blockWrites.find(({ id }) => id === 'c')?.patch).toEqual({
        x: 257,
        y: -8,
        nextBlockId: result.idMap.new
      })
      expect(
        result.blockWrites.find(({ id }) => id === result.idMap.new)?.create
      ).toMatchObject({ x: 514, y: -8 })
      expect(result.blockWrites.find(({ id }) => id === 'a')).toBeUndefined()
    })

    it('uses the predecessor bounds at negative coordinates and skips deleted obstacles', async () => {
      readRows([
        row('c', 'StepBlock', null, 0, { x: -1000, y: -300 }),
        row('cc', 'CardBlock', 'c', 0),
        row('deleted', 'StepBlock', null, 1, {
          x: -743,
          y: -300,
          deletedAt: '2026-11-30T00:00:00Z'
        })
      ])
      const result = await plan(add())
      expect(
        result.blockWrites.find(({ id }) => id === result.idMap.new)?.create
      ).toMatchObject({ x: -743, y: -300 })
    })

    it('moves along x when y is explicit and rejects overflow without truncation', async () => {
      readRows([
        row('c', 'StepBlock', null, 0, { x: 0, y: 0 }),
        row('cc', 'CardBlock', 'c', 0),
        row('obstacle', 'StepBlock', null, 1, { x: 257, y: 0 }),
        row('oc', 'CardBlock', 'obstacle', 0)
      ])
      const result = await plan(add({ y: 0 }))
      expect(
        result.blockWrites.find(({ id }) => id === result.idMap.new)?.create
      ).toMatchObject({ x: 514, y: 0 })
      readRows([
        row('c', 'StepBlock', null, 0, { x: 2147483600, y: 0 }),
        row('cc', 'CardBlock', 'c', 0)
      ])
      await expect(plan(add())).rejects.toThrow('VALIDATION_FAILED')
    })

    it('rejects forward connection cycles and newly assigned deleted targets', async () => {
      await expect(
        plan(
          editInput.parse({
            journeyId: journey.id,
            expectedRevision: '1',
            idempotencyKey: '53e8ac4b-facd-4597-a300-a100b787ba09',
            commands: [
              {
                ...add()[0],
                connection: { predecessor: { local: 'other' }, successor: null }
              },
              {
                type: 'step_add',
                key: 'other',
                cardKey: 'other_card',
                placement: end,
                connection: { predecessor: { local: 'new' }, successor: null }
              }
            ]
          }).commands
        )
      ).rejects.toThrow('VALIDATION_FAILED')
      readRows(
        base().map((block) =>
          block.id === 'b'
            ? { ...block, deletedAt: '2026-11-30T00:00:00Z' }
            : block
        )
      )
      await expect(
        plan(
          add({
            connection: { predecessor: { id: 'a' }, successor: { id: 'b' } }
          })
        )
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    })
  })

  describe('Card starters', () => {
    const imageSource = { source: 'unsplash', id: 'starter-image' } as const
    const videoSource = {
      source: 'internal',
      videoId: '1_jf-0-0',
      languageId: '529'
    } as const
    const media = {
      website: false,
      sources: new Map<string, ReadyMedia>([
        [
          mediaSourceKey(imageSource),
          {
            kind: 'image',
            src: 'https://images.unsplash.com/starter-image',
            width: 1200,
            height: 800,
            blurhash: 'trusted-blurhash'
          }
        ],
        [
          mediaSourceKey(videoSource),
          {
            kind: 'video',
            source: 'internal',
            videoId: videoSource.videoId,
            videoVariantLanguageId: videoSource.languageId,
            title: null,
            description: null,
            image: null,
            duration: 3600,
            subtitleLanguageIds: [],
            subtitleStatus: 'unavailable'
          }
        ]
      ])
    }
    const card = { local: 'new_card' }
    const examples = [
      [{ kind: 'video', source: videoSource }, ['VideoBlock']],
      [
        { kind: 'intro', source: videoSource },
        ['TypographyBlock', 'TypographyBlock', 'TypographyBlock', 'ButtonBlock']
      ],
      [
        { kind: 'poll', source: imageSource, options: ['A', 'B', 'C', 'D'] },
        [
          'TypographyBlock',
          'TypographyBlock',
          'RadioQuestionBlock',
          'TypographyBlock'
        ]
      ],
      [
        { kind: 'form', source: imageSource, submitLabel: 'Send prayer' },
        [
          'TypographyBlock',
          'TypographyBlock',
          'TextResponseBlock',
          'ButtonBlock',
          'TypographyBlock'
        ]
      ],
      [
        { kind: 'quote', source: imageSource, quote: 'A substituted quote' },
        ['TypographyBlock', 'TypographyBlock', 'TypographyBlock']
      ],
      [
        { kind: 'cta', source: imageSource },
        [
          'TypographyBlock',
          'TypographyBlock',
          'ButtonBlock',
          'ButtonBlock',
          'ButtonBlock'
        ]
      ]
    ] satisfies Array<[CardStarterCommand['starter'], string[]]>

    it.each(
      examples.map(([starter, types]) => ({
        kind: starter.kind,
        starter,
        types,
        actionCount: { video: 2, intro: 2, poll: 6, form: 3, quote: 3, cta: 2 }[
          starter.kind
        ]
      }))
    )(
      'plans the $kind recipe on a Card created in the same batch',
      async ({ starter, types, actionCount }) => {
        const commands = editInput.parse({
          journeyId: journey.id,
          expectedRevision: '0',
          idempotencyKey: 'apply-card-starter-recipe',
          commands: [
            {
              type: 'step_add',
              key: 'new_step',
              cardKey: card.local,
              placement: end
            },
            { type: 'card_starter_apply', card, key: 'starter', starter }
          ]
        }).commands
        const plan = await planStructure(tx, journey, commands, media)
        expect(plan.actionCount).toBe(actionCount)
        const created = plan.blockWrites.flatMap((write) =>
          write.create ? [write.create] : []
        )
        const target = created.find((block) => block.id === plan.idMap.new_card)
        const content = created
          .filter(
            (block) =>
              block.parentBlockId === target?.id && block.parentOrder !== null
          )
          .sort(
            (first, second) =>
              Number(first.parentOrder) - Number(second.parentOrder)
          )
        expect(content.map((block) => block.typename)).toEqual(types)
        expect(plan.changes).toHaveLength(1)
        expect(plan.changes[0].media).toBe(true)
        expect(plan.actionWrites).toEqual([])

        if (starter.kind === 'video') {
          expect(content[0]).toMatchObject({
            startAt: 2048,
            endAt: 2058,
            autoplay: true,
            muted: false
          })
        } else {
          if (starter.kind === 'intro')
            expect(target).toMatchObject({ fullscreen: false })
          expect(
            created.find((block) => block.id === target?.coverBlockId)
          ).toMatchObject({
            parentBlockId: target?.id,
            parentOrder: null,
            typename: starter.kind === 'intro' ? 'VideoBlock' : 'ImageBlock'
          })
        }
        if (['poll', 'form', 'quote'].includes(starter.kind))
          expect(content.at(-1)).toMatchObject({ color: 'secondary' })
        if (starter.kind === 'form') {
          expect(content[3]).toMatchObject({
            submitEnabled: true,
            label: 'Send prayer'
          })
          expect(
            created.filter((block) => block.parentBlockId === content[3].id)
          ).toHaveLength(2)
        }
        if (starter.kind === 'poll') {
          expect(
            created
              .filter((block) => block.parentBlockId === content[2].id)
              .sort(
                (first, second) =>
                  Number(first.parentOrder) - Number(second.parentOrder)
              )
              .map((block) => block.label)
          ).toEqual(['A', 'B', 'C', 'D'])
        }
        if (starter.kind === 'quote') {
          expect(target).toMatchObject({
            fullscreen: false,
            themeMode: 'dark',
            themeName: 'base'
          })
          expect(content[1].content).toBe('A substituted quote')
        }
        if (starter.kind === 'intro' || starter.kind === 'cta') {
          const iconNames = created
            .filter((block) => block.typename === 'IconBlock')
            .map((block) => block.name)
          expect(iconNames).toContain('ArrowForwardRounded')
          if (starter.kind === 'cta') {
            expect(iconNames).toContain('ChatBubbleOutlineRounded')
            expect(iconNames).toContain('SendRounded')
          }
        }
      }
    )

    it.each(
      ['step_add', 'card_set'].flatMap((layoutCommand) =>
        [false, true].flatMap((fullscreen) =>
          [false, true].map((starterFirst) => ({
            layoutCommand,
            fullscreen,
            starterFirst
          }))
        )
      )
    )(
      'uses the explicit $layoutCommand layout $fullscreen with Intro first: $starterFirst',
      async ({ layoutCommand, fullscreen, starterFirst }) => {
        const target = layoutCommand === 'step_add' ? card : { id: 'cc' }
        const layout: StructureCommands[number] =
          layoutCommand === 'step_add'
            ? {
                type: 'step_add',
                key: 'new_step',
                cardKey: card.local,
                placement: end,
                card: { fullscreen }
              }
            : { type: 'card_set', blockId: 'cc', fullscreen }
        const starter: CardStarterCommand = {
          type: 'card_starter_apply',
          card: target,
          key: 'starter',
          starter: { kind: 'intro', source: videoSource }
        }
        const { commands } = editInput.parse({
          journeyId: journey.id,
          expectedRevision: '0',
          idempotencyKey: 'intro-explicit-layout',
          commands: starterFirst ? [starter, layout] : [layout, starter]
        })
        const saving = planStructure(tx, journey, commands, media)
        if (fullscreen) {
          await expect(saving).rejects.toThrow('VALIDATION_FAILED')
          expect(tx.block.create).not.toHaveBeenCalled()
          expect(tx.block.update).not.toHaveBeenCalled()
          return
        }
        const result = await saving
        const cardId = 'id' in target ? target.id : result.idMap[target.local]
        const cardWrite = result.blockWrites.find(({ id }) => id === cardId)
        expect(cardWrite?.create ?? cardWrite?.patch).toMatchObject({
          fullscreen: false,
          coverBlockId: expect.any(String)
        })
        expect(
          result.blockWrites.find(
            ({ create }) => create?.id === result.idMap.starter_title
          )?.create
        ).toMatchObject({
          parentBlockId: cardId,
          typename: 'TypographyBlock',
          content: "Jesus: History's Most Influential Figure?"
        })
        expect(
          result.blockWrites.find(
            ({ create }) =>
              create?.parentBlockId === cardId &&
              create?.typename === 'VideoBlock'
          )?.create
        ).toMatchObject({ autoplay: true, muted: true, parentOrder: null })
      }
    )

    it('rejects a populated target even if the batch also removes its content', async () => {
      const commands: StructureCommands = [
        { type: 'block_remove', block: { id: 'text' } },
        {
          type: 'card_starter_apply',
          card: { id: 'ac' },
          key: 'starter',
          starter: { kind: 'quote', source: imageSource }
        }
      ]
      await expect(planStructure(tx, journey, commands, media)).rejects.toThrow(
        'VALIDATION_FAILED'
      )
    })

    it('accepts an existing empty Card and rejects a source missing from the authorized projection', async () => {
      readRows([row('a', 'StepBlock', null, 0), row('ac', 'CardBlock', 'a', 0)])
      const command: CardStarterCommand = {
        type: 'card_starter_apply',
        card: { id: 'ac' },
        key: 'starter',
        starter: { kind: 'quote', source: imageSource }
      }
      await expect(
        planStructure(tx, journey, [command], media)
      ).resolves.toMatchObject({
        idMap: { starter_title: expect.any(String) }
      })
      await expect(
        planStructure(tx, journey, [command], { ...media, sources: new Map() })
      ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
    })
  })

  it('attaches media to a poll option created in the same form batch', async () => {
    const source = { source: 'unsplash' as const, id: 'poll-image' }
    const { commands } = editInput.parse({
      journeyId: journey.id,
      expectedRevision: '0',
      idempotencyKey: 'combined-form-media-edit',
      commands: [
        {
          type: 'poll_option_add',
          question: { id: 'poll' },
          key: 'maybe',
          label: 'Maybe',
          placement: end
        },
        {
          type: 'media_slot_set',
          target: { slot: 'poll', owner: { local: 'maybe' } },
          media: { kind: 'image', source, alt: 'A new option image' }
        }
      ]
    })
    const result = await planStructure(tx, journey, commands, {
      website: false,
      sources: new Map([
        [
          mediaSourceKey(source),
          {
            kind: 'image',
            src: 'https://images.unsplash.com/poll-image',
            width: 1200,
            height: 800,
            blurhash: 'trusted-blurhash'
          }
        ]
      ])
    })
    const option = result.blockWrites.find(
      (write) => write.id === result.idMap.maybe
    )?.create
    expect(option).toMatchObject({
      typename: 'RadioOptionBlock',
      parentBlockId: 'poll',
      parentOrder: 2,
      label: 'Maybe',
      pollOptionImageBlockId: expect.any(String)
    })
    expect(
      result.blockWrites.find(
        (write) => write.id === option?.pollOptionImageBlockId
      )?.create
    ).toMatchObject({
      typename: 'ImageBlock',
      parentBlockId: result.idMap.maybe,
      src: 'https://images.unsplash.com/poll-image',
      alt: 'A new option image'
    })
    expect(result.changes[0].media).toBe(true)
  })

  it('resolves forward placement anchors and rejects cyclic placement dependencies', async () => {
    const commands: StructureCommands = [
      {
        type: 'step_add',
        key: 'first',
        cardKey: 'first_card',
        connection: 'none',
        placement: { position: 'before', anchor: { local: 'last' } }
      },
      { type: 'step_add', key: 'last', cardKey: 'last_card', placement: end }
    ]
    const result = await plan(commands)
    expect(
      result.blockWrites.find((write) => write.id === result.idMap.first)
        ?.create?.parentOrder
    ).toBe(3)
    expect(
      result.blockWrites.find((write) => write.id === result.idMap.last)?.create
        ?.parentOrder
    ).toBe(4)
    await expect(
      plan([
        commands[0],
        {
          type: 'step_add',
          key: 'last',
          cardKey: 'last_card',
          placement: { position: 'after', anchor: { local: 'first' } }
        }
      ])
    ).rejects.toThrow('VALIDATION_FAILED')
  })

  it('rejects a newly assigned Step with an invalid owning parent or missing Card', async () => {
    for (const target of [
      row('bad', 'StepBlock', 'ac', 2),
      row('bad', 'StepBlock', null, 3)
    ]) {
      readRows([...base(), target])
      await expect(
        plan([
          {
            type: 'step_default_set',
            step: { id: 'a' },
            destination: { id: 'bad' }
          }
        ])
      ).rejects.toThrow('VALIDATION_FAILED')
    }
  })

  it.each(['existing', 'local'] as const)(
    'rejects a default self continuation using %s references',
    async (reference) => {
      await expect(
        plan(
          reference === 'existing'
            ? [
                { type: 'step_position_set', step: { id: 'a' }, x: 1, y: 2 },
                {
                  type: 'step_default_set',
                  step: { id: 'a' },
                  destination: { id: 'a' }
                }
              ]
            : [
                {
                  type: 'step_default_set',
                  step: { local: 'new' },
                  destination: { local: 'new' }
                },
                {
                  type: 'step_add',
                  key: 'new',
                  cardKey: 'new_card',
                  placement: end
                }
              ]
        )
      ).rejects.toThrow('VALIDATION_FAILED')
    }
  )

  it.each([
    'content',
    'settings',
    'action-change',
    'action-add',
    'action-remove'
  ])('refuses redo that would hide a newer subtree %s edit', async (edit) => {
    const initial = [
      ...base(),
      row('btext', 'TypographyBlock', 'bc', 1, { content: 'Original heading' })
    ]
    const initialActions = [action('yes', 'b'), action('no', 'c')]
    if (edit !== 'action-add') initialActions.push(action('button', 'c'))
    readRows(initial, initialActions)
    const saved = await plan([{ type: 'step_remove', step: { id: 'b' } }])
    const current = initial.map((block) =>
      block.id === 'btext'
        ? {
            ...block,
            ...(edit === 'content' ? { content: 'New human heading' } : {}),
            ...(edit === 'settings'
              ? { settings: { human: 'New setting' } }
              : {})
          }
        : block
    )
    const currentActions = initialActions.filter(
      (item) => item.parentBlockId !== 'button'
    )
    if (edit !== 'action-remove')
      currentActions.push(
        action('button', edit === 'action-change' ? 'a' : 'c')
      )
    readRows(current, currentActions)
    await expect(
      planStructureHistory(tx, journey, saved.changes, 'redo')
    ).rejects.toThrow('HISTORY_CONFLICT')
  })

  it('keeps all incoming route rows unchanged in a delete-only plan and reports them', async () => {
    const result = await plan([{ type: 'step_remove', step: { id: 'b' } }])
    expect(result.actionWrites).toEqual([])
    expect(result.blockWrites.find((write) => write.id === 'a')).toBeUndefined()
    expect(result.affectedLinks).toEqual([
      { sourceBlockId: 'a', kind: 'default', destinationStepId: 'b' },
      { sourceBlockId: 'yes', kind: 'action', destinationStepId: 'b' }
    ])
    expect(
      result.blockWrites.filter((write) => write.patch.deletedAt)
    ).toHaveLength(5)
    expect(
      result.changes[0].blocks.filter((change) => change.id === 'a')
    ).toEqual([])
  })

  it('resolves a forward local target and creates complete button icons before execution', async () => {
    const result = await plan([
      {
        type: 'action_set',
        block: { id: 'yes' },
        action: { kind: 'step', destination: { local: 'new' } }
      },
      {
        type: 'step_add',
        key: 'new',
        cardKey: 'new_card',
        placement: end,
        content: [
          { key: 'new_button', content: { kind: 'button', label: 'Next' } }
        ]
      }
    ])
    expect(result.idMap).toMatchObject({
      new: expect.any(String),
      new_card: expect.any(String),
      new_button: expect.any(String)
    })
    const button = result.blockWrites.find(
      (write) => write.id === result.idMap.new_button
    )!.create!
    expect(button).toMatchObject({
      parentBlockId: result.idMap.new_card,
      label: 'Next',
      submitEnabled: false
    })
    expect(
      result.blockWrites.filter(
        (write) => write.create?.typename === 'IconBlock'
      )
    ).toHaveLength(2)
    expect(
      result.actionWrites.find((write) => write.id === 'yes')?.value?.blockId
    ).toBe(result.idMap.new)
  })

  it('keeps declaration order for repeated insertion after one anchor', async () => {
    const result = await plan([
      {
        type: 'step_add',
        key: 'first',
        cardKey: 'first_card',
        connection: 'none',
        placement: { position: 'after', anchor: { id: 'a' } }
      },
      {
        type: 'step_add',
        key: 'second',
        cardKey: 'second_card',
        connection: 'none',
        placement: { position: 'after', anchor: { id: 'a' } }
      }
    ])
    expect(
      result.blockWrites.find((write) => write.id === result.idMap.first)
        ?.create?.parentOrder
    ).toBe(1)
    expect(
      result.blockWrites.find((write) => write.id === result.idMap.second)
        ?.create?.parentOrder
    ).toBe(2)
  })

  it('rejects newly assigned routes to a Step deleted later in the same batch', async () => {
    await expect(
      plan([
        {
          type: 'action_set',
          block: { id: 'no' },
          action: { kind: 'step', destination: { id: 'b' } }
        },
        { type: 'step_remove', step: { id: 'b' } }
      ])
    ).rejects.toThrow('ACCESS_DENIED_OR_NOT_FOUND')
  })

  it('rejects a destructive overlap even when the child edit is a no-op', async () => {
    await expect(
      plan([
        { type: 'typography_set', blockId: 'text', content: 'Human text' },
        { type: 'step_remove', step: { id: 'a' } }
      ])
    ).rejects.toThrow('VALIDATION_FAILED')
  })

  it('copies the placed text duplicate when its Step is duplicated in the same batch', async () => {
    readRows(base().slice(0, 3))
    const result = await plan([
      {
        type: 'block_duplicate',
        source: { id: 'text' },
        key: 'text_copy',
        placement: { position: 'after', anchor: { id: 'text' } }
      },
      {
        type: 'step_duplicate',
        source: { id: 'a' },
        key: 'step_copy',
        placement: { position: 'after', anchor: { id: 'a' } }
      }
    ])
    const mappings = result.duplicateMaps.step_copy
    const copiedCardId = mappings.find(
      ({ sourceId }) => sourceId === 'ac'
    )!.blockId
    const copiedText = result.blockWrites
      .map(({ create }) => create)
      .filter((row) => row?.parentBlockId === copiedCardId)
      .map((row) => ({ content: row!.content, parentOrder: row!.parentOrder }))
      .sort((a, b) => Number(a.parentOrder) - Number(b.parentOrder))
    expect(copiedText).toEqual([
      { content: 'Human text', parentOrder: 0 },
      { content: 'Human text', parentOrder: 1 }
    ])
  })

  it('copies a complete Step with new owned icon references and the source default cleared', async () => {
    const result = await plan([
      {
        type: 'step_duplicate',
        source: { id: 'b' },
        key: 'copy',
        placement: end
      }
    ])
    expect(Object.keys(result.duplicateIdMap).sort()).toEqual([
      'b',
      'bc',
      'button',
      'endicon',
      'icon'
    ])
    const copied = result.blockWrites.find(
      (write) => write.id === result.duplicateIdMap.button
    )!.create!
    expect(copied).toMatchObject({
      parentBlockId: result.duplicateIdMap.bc,
      startIconId: result.duplicateIdMap.icon,
      endIconId: result.duplicateIdMap.endicon,
      submitEnabled: false
    })
    expect(
      result.blockWrites.find((write) => write.id === result.idMap.copy)?.create
        ?.nextBlockId
    ).toBeNull()
  })

  describe('crowded map clearance', () => {
    const fixture = () => [
      row('a', 'StepBlock', null, 0, { nextBlockId: 'b', x: 0, y: -8 }),
      row('ac', 'CardBlock', 'a', 0),
      ...['continue', 'link', 'branch', 'chat', 'phone'].map((id, index) =>
        row(id, 'ButtonBlock', 'ac', index, { submitEnabled: false })
      ),
      row('b', 'StepBlock', null, 3, { nextBlockId: 'c', x: 257, y: -8 }),
      row('bc', 'CardBlock', 'b', 0),
      row('email', 'ButtonBlock', 'bc', 0, { submitEnabled: false }),
      row('c', 'StepBlock', null, 4, { x: 514, y: -8 }),
      row('cc', 'CardBlock', 'c', 0),
      row('d', 'StepBlock', null, 1, { nextBlockId: 'e', x: 225, y: 180 }),
      row('dc', 'CardBlock', 'd', 0),
      row('join', 'ButtonBlock', 'dc', 0, { submitEnabled: false }),
      row('e', 'StepBlock', null, 2, { x: 225, y: 400 }),
      row('ec', 'CardBlock', 'e', 0)
    ]
    const routes = (): ActionState[] => [
      { ...emptyAction('link'), parentStepId: 'a', url: 'https://example.com' },
      {
        ...emptyAction('chat'),
        parentStepId: 'a',
        chatUrl: 'https://wa.me/123'
      },
      {
        ...emptyAction('phone'),
        parentStepId: 'a',
        phone: '+15555555555',
        countryCode: 'US',
        contactAction: 'call'
      },
      action('continue', 'b'),
      action('branch', 'd'),
      { ...emptyAction('email'), parentStepId: 'b', email: 'test@example.com' },
      { ...action('join', 'c'), parentStepId: 'd' }
    ]
    type Bounds = {
      id: string
      owner: string
      x: number
      y: number
      width: number
      height: number
    }
    function renderedBounds(
      blocks: BlockState[],
      actions: ActionState[]
    ): Bounds[] {
      return blocks
        .filter(({ typename }) => typename === 'StepBlock')
        .flatMap((step) => {
          const card = blocks.find(
            ({ parentBlockId }) => parentBlockId === step.id
          )!
          const rows = blocks
            .filter(
              ({ parentBlockId, typename }) =>
                parentBlockId === card.id && typename === 'ButtonBlock'
            )
            .sort((a, b) => Number(a.parentOrder) - Number(b.parentOrder))
          const x = Number(step.x),
            y = Number(step.y),
            owner = idOf(step)
          let externalIndex = 0
          return [
            {
              id: owner,
              owner,
              x,
              y,
              width: STEP_NODE_WIDTH,
              height: STEP_NODE_HEIGHT + rows.length * ACTION_BUTTON_HEIGHT
            },
            ...rows.flatMap((block, index) => {
              const action = actions.find(
                ({ parentBlockId }) => parentBlockId === block.id
              )
              if (
                !action ||
                ![action.url, action.email, action.phone, action.chatUrl].some(
                  (value) => typeof value === 'string'
                )
              )
                return []
              const bounds = {
                id: idOf(block),
                owner,
                x: x + 300,
                y:
                  y +
                  76 +
                  ACTION_BUTTON_HEIGHT * (index + 1) +
                  45 * externalIndex,
                width: 216,
                height: 45
              }
              externalIndex++
              return [bounds]
            })
          ]
        })
    }
    function expectClearance(bounds: Bounds[], owner?: string) {
      bounds.forEach((first, index) =>
        bounds.slice(index + 1).forEach((second) => {
          if (first.owner === second.owner) return
          if (owner && first.owner !== owner && second.owner !== owner) return
          expect({
            pair: [first.id, second.id],
            clear:
              first.x + first.width + CONNECTED_STEP_GAP <= second.x ||
              second.x + second.width + CONNECTED_STEP_GAP <= first.x ||
              first.y + first.height + CONNECTED_STEP_GAP <= second.y ||
              second.y + second.height + CONNECTED_STEP_GAP <= first.y
          }).toEqual({ pair: [first.id, second.id], clear: true })
        })
      )
    }
    function savedBlocks(
      original: BlockState[],
      result: Awaited<ReturnType<typeof plan>>
    ) {
      return [
        ...original.map((block) => ({
          ...block,
          ...result.blockWrites.find(({ id }) => id === block.id)?.patch
        })),
        ...result.blockWrites.flatMap(({ create }) => (create ? [create] : []))
      ]
    }

    function reloadBlocks(blocks: BlockState[], actions: ActionState[] = []) {
      const steps = blocks.filter(
        ({ typename, deletedAt }) =>
          typename === 'StepBlock' && deletedAt === null
      )
      const fallback = stepNodeFallbackPositions(
        steps.map((step) => {
          const card = blocks.find(
            ({ parentBlockId }) => parentBlockId === step.id
          )!
          const rows = blocks.filter(
            ({ parentBlockId, typename }) =>
              parentBlockId === card.id && typename === 'ButtonBlock'
          )
          return {
            id: idOf(step),
            nextBlockId:
              typeof step.nextBlockId === 'string' ? step.nextBlockId : null,
            actionCount: rows.length,
            actionTargets: rows.flatMap((row) => {
              const target = actions.find(
                ({ parentBlockId }) => parentBlockId === row.id
              )?.blockId
              return typeof target === 'string' ? [target] : []
            })
          }
        })
      )
      const initialized = initializeMissingStepPositions(
        steps.map((step) => ({
          id: idOf(step),
          x: typeof step.x === 'number' ? step.x : null,
          y: typeof step.y === 'number' ? step.y : null,
          height: renderedBounds(blocks, actions).find(
            ({ id }) => id === step.id
          )!.height
        })),
        fallback
      )
      return blocks.map((block) => ({
        ...block,
        ...initialized.find(({ id }) => id === block.id)
      }))
    }
    async function expectHistory(
      original: BlockState[],
      result: Awaited<ReturnType<typeof plan>>,
      actions: ActionState[] = []
    ) {
      const saved = savedBlocks(original, result)
      const savedActions = [
        ...actions,
        ...result.actionWrites.flatMap(({ value }) => (value ? [value] : []))
      ]
      tx.action.findMany.mockResolvedValue([])
      readRows(saved, savedActions)
      const undo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'undo'
      )
      const restored = savedBlocks(saved, undo)
      expect(restored.filter(({ deletedAt }) => deletedAt === null)).toEqual(
        original
      )
      readRows(restored, actions)
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(savedBlocks(restored, redo)).toEqual(saved)
    }

    it.each([
      { duplicateFirst: true, hasLink: false },
      { duplicateFirst: false, hasLink: false },
      { duplicateFirst: true, hasLink: true },
      { duplicateFirst: false, hasLink: true }
    ])(
      'places an ordinary continuation after its duplicate anchor, duplicate first: $duplicateFirst, source Link: $hasLink',
      async ({ duplicateFirst, hasLink }) => {
        const original = [
          row('a', 'StepBlock', null, 0, { x: 0, y: 0 }),
          row('ac', 'CardBlock', 'a', 0),
          ...(hasLink
            ? [row('link', 'ButtonBlock', 'ac', 0, { submitEnabled: false })]
            : [])
        ]
        const actions = hasLink
          ? [
              {
                ...emptyAction('link'),
                parentStepId: 'a',
                url: 'https://example.com'
              }
            ]
          : []
        readRows(original, actions)
        const commands: StructureCommands = [
          {
            type: 'step_duplicate',
            source: { id: 'a' },
            key: 'copy',
            placement: end
          },
          {
            type: 'step_add',
            key: 'next',
            cardKey: 'next_card',
            placement: { position: 'after', anchor: { local: 'copy' } }
          }
        ]
        const result = await plan(
          duplicateFirst ? commands : commands.reverse()
        )
        await executeStructure(tx, result)
        const saved = savedBlocks(original, result)
        const copy = saved.find(({ id }) => id === result.idMap.copy)!
        const next = saved.find(({ id }) => id === result.idMap.next)!
        const savedActions = [
          ...actions,
          ...result.actionWrites.flatMap(({ value }) => (value ? [value] : []))
        ]
        expect(copy).toMatchObject({
          x: 257,
          y: hasLink ? 189 : 0,
          nextBlockId: next.id
        })
        expectClearance(renderedBounds(saved, savedActions))
        expect(next).toMatchObject({ x: hasLink ? 814 : 514, y: copy.y })
        expect(saved.find(({ id }) => id === 'a')).toMatchObject({ x: 0, y: 0 })
        expectClearance(
          renderedBounds(reloadBlocks(saved, savedActions), savedActions)
        )
        await expectHistory(original, result, actions)
      }
    )

    it('preserves an explicit duplicate move that clears rendered nodes inside a rectangular reserve', async () => {
      const original = [
        row('a', 'StepBlock', null, 0, { x: 0, y: 0 }),
        row('ac', 'CardBlock', 'a', 0),
        row('link', 'ButtonBlock', 'ac', 0, { submitEnabled: false }),
        row('b', 'StepBlock', null, 1, { x: 1200, y: 0 }),
        row('bc', 'CardBlock', 'b', 0)
      ]
      const actions = [
        {
          ...emptyAction('link'),
          parentStepId: 'a',
          url: 'https://example.com'
        }
      ]
      readRows(original, actions)
      const result = await plan([
        {
          type: 'step_duplicate',
          source: { id: 'b' },
          key: 'copy',
          placement: end
        },
        { type: 'step_position_set', step: { local: 'copy' }, x: 257, y: -100 }
      ])
      const saved = savedBlocks(original, result)
      expect(saved.find(({ id }) => id === result.idMap.copy)).toMatchObject({
        x: 257,
        y: -100
      })
      expectClearance(
        renderedBounds(reloadBlocks(saved, actions), actions),
        result.idMap.copy
      )
      await executeStructure(tx, result)
      await expectHistory(original, result, actions)
    })

    it.each([false, true])(
      'duplicates within the edit budget with 199 existing unset Steps, source Link: %s',
      async (hasLink) => {
        const original = Array.from({ length: 199 }, (_, index) => [
          row('step_' + index, 'StepBlock', null, index),
          row('card_' + index, 'CardBlock', 'step_' + index, 0)
        ]).flat()
        const actions = hasLink
          ? [
              {
                ...emptyAction('link'),
                parentStepId: 'step_0',
                url: 'https://example.com'
              }
            ]
          : []
        if (hasLink)
          original.push(
            row('link', 'ButtonBlock', 'card_0', 0, { submitEnabled: false })
          )
        readRows(original, actions)
        const result = await plan([
          {
            type: 'step_duplicate',
            source: { id: 'step_0' },
            key: 'copy',
            placement: end
          }
        ])
        await executeStructure(tx, result)
        expect(result.objectCount).toBeLessThanOrEqual(200)
        const saved = savedBlocks(original, result)
        const savedActions = [
          ...actions,
          ...result.actionWrites.flatMap(({ value }) => (value ? [value] : []))
        ]
        const reloaded = reloadBlocks(saved, savedActions)
        expectClearance(
          renderedBounds(reloaded, savedActions),
          result.idMap.copy
        )
        expect(
          saved.filter(
            ({ typename, x, y }) =>
              typename === 'StepBlock' && x === null && y === null
          ).length
        ).toBeGreaterThan(190)
        readRows(reloaded, savedActions)
        expect((await plan([])).blockWrites).toEqual([])
        await expectHistory(original, result, actions)
      }
    )

    it.each([
      { x: 0, y: -8 },
      { x: null, y: null }
    ])(
      'places a duplicate after removing its source with coordinates $x, $y',
      async ({ x, y }) => {
        const original = [
          row('a', 'StepBlock', null, 0, { x, y }),
          row('ac', 'CardBlock', 'a', 0),
          row('b', 'StepBlock', null, 1, { x: 257, y: -8 }),
          row('bc', 'CardBlock', 'b', 0)
        ]
        readRows(original)
        const result = await plan([
          {
            type: 'step_duplicate',
            source: { id: 'a' },
            key: 'copy',
            placement: end
          },
          { type: 'step_remove', step: { id: 'a' } }
        ])
        await executeStructure(tx, result)
        const saved = savedBlocks(original, result)
        const surviving = saved.filter(({ deletedAt }) => deletedAt === null)
        expect(surviving.map(({ id }) => id)).toEqual([
          'b',
          'bc',
          result.idMap.copy,
          result.duplicateIdMap.ac
        ])
        expect(surviving.find(({ id }) => id === 'b')).toEqual(original[2])
        expect(
          surviving.find(({ id }) => id === result.idMap.copy)
        ).toMatchObject({
          x: 257,
          y: STEP_NODE_HEIGHT + CONNECTED_STEP_GAP - 8,
          nextBlockId: null
        })
        expectClearance(renderedBounds(surviving, []))
        readRows(saved)
        expect((await plan([])).blockWrites).toEqual([])
        tx.action.findMany.mockResolvedValue([])
        const undo = await planStructureHistory(
          tx,
          journey,
          result.changes,
          'undo'
        )
        const restored = savedBlocks(saved, undo)
        expect(restored.filter(({ deletedAt }) => deletedAt === null)).toEqual(
          original
        )
        readRows(restored)
        const redo = await planStructureHistory(
          tx,
          journey,
          result.changes,
          'redo'
        )
        expect(savedBlocks(restored, redo)).toEqual(saved)
      }
    )

    it('places a duplicate clear of a saved main path and branch without moving either', async () => {
      const original = fixture()
      readRows(original, routes())
      const result = await plan([
        {
          type: 'step_duplicate',
          source: { id: 'a' },
          key: 'copy',
          placement: end
        }
      ])
      await executeStructure(tx, result)
      const saved = savedBlocks(original, result)
      const copied = saved.find(({ id }) => id === result.idMap.copy)!
      expect(tx.block.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: copied.id },
          data: expect.objectContaining({ x: copied.x, y: copied.y })
        })
      )
      expect(
        saved.filter(({ id }) => original.some((block) => block.id === id))
      ).toEqual(original)
      const savedActions = [
        ...routes(),
        ...result.actionWrites.flatMap(({ value }) => (value ? [value] : []))
      ]
      const bounds = renderedBounds(saved, savedActions)
      expectClearance(bounds, idOf(copied))
      readRows(saved, savedActions)
      expect((await plan([])).blockWrites).toEqual([])
      expect(copied.nextBlockId).toBeNull()
      for (const source of routes().filter(
        ({ parentStepId }) => parentStepId === 'a'
      )) {
        expect(
          savedActions.find(
            ({ parentBlockId }) =>
              parentBlockId ===
              result.duplicateIdMap[requiredString(source.parentBlockId)]
          )
        ).toEqual({
          ...source,
          customizable: false,
          parentBlockId:
            result.duplicateIdMap[requiredString(source.parentBlockId)],
          parentStepId: copied.id
        })
      }
      tx.action.findMany.mockResolvedValue([])
      const undo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'undo'
      )
      const restored = savedBlocks(saved, undo)
      expect(restored.filter(({ deletedAt }) => deletedAt === null)).toEqual(
        original
      )
      const restoredActions = savedActions.filter(
        ({ parentBlockId }) =>
          !undo.actionWrites.some(
            ({ id, value }) => id === parentBlockId && value === null
          )
      )
      readRows(restored, restoredActions)
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(savedBlocks(restored, redo)).toEqual(saved)
    })

    it.each([
      { x: null, y: 292 },
      { x: 1114, y: null },
      { x: null, y: null }
    ])(
      'keeps duplicate clearance on Admin reload with unset obstacle axes: $x, $y',
      async ({ x, y }) => {
        const original = [
          row('a', 'StepBlock', null, 0, { nextBlockId: 'b', x: 1114, y: 0 }),
          row('ac', 'CardBlock', 'a', 0),
          row('link', 'ButtonBlock', 'ac', 0, { submitEnabled: false }),
          row('b', 'StepBlock', null, 1, { nextBlockId: 'c', x: 3000, y: 0 }),
          row('bc', 'CardBlock', 'b', 0),
          row('other_link', 'ButtonBlock', 'bc', 0, { submitEnabled: false }),
          row('c', 'StepBlock', null, 2, { x, y }),
          row('cc', 'CardBlock', 'c', 0)
        ]
        const actions = ['link', 'other_link'].map((id, index) => ({
          ...emptyAction(id),
          parentStepId: index === 0 ? 'a' : 'b',
          url: 'https://example.com'
        }))
        readRows(original, actions)
        const result = await plan([
          {
            type: 'step_duplicate',
            source: { id: 'a' },
            key: 'copy',
            placement: end
          }
        ])
        await executeStructure(tx, result)
        const saved = savedBlocks(original, result)
        const savedActions = [
          ...actions,
          ...result.actionWrites.flatMap(({ value }) => (value ? [value] : []))
        ]
        const reloaded = reloadBlocks(saved, savedActions)
        expectClearance(
          renderedBounds(reloaded, savedActions),
          result.idMap.copy
        )
        for (const step of original.filter(
          ({ typename }) => typename === 'StepBlock'
        )) {
          const persisted = saved.find(({ id }) => id === step.id)!
          if (typeof step.x === 'number') expect(persisted.x).toBe(step.x)
          if (typeof step.y === 'number') expect(persisted.y).toBe(step.y)
        }
        readRows(reloaded, savedActions)
        expect((await plan([])).blockWrites).toEqual([])
        tx.action.findMany.mockResolvedValue([])
        const undo = await planStructureHistory(
          tx,
          journey,
          result.changes,
          'undo'
        )
        const restored = savedBlocks(saved, undo)
        expect(restored.filter(({ deletedAt }) => deletedAt === null)).toEqual(
          original
        )
        readRows(restored, actions)
        const redo = await planStructureHistory(
          tx,
          journey,
          result.changes,
          'redo'
        )
        expect(savedBlocks(restored, redo)).toEqual(saved)
      }
    )

    it('arranges cards and external action rows with clearance while preserving routes and history', async () => {
      const original = fixture()
      readRows(original, routes())
      const result = await plan([{ type: 'graph_auto_arrange' }])
      await executeStructure(tx, result)
      const saved = savedBlocks(original, result)
      for (const step of saved.filter(
        ({ typename }) => typename === 'StepBlock'
      )) {
        if (!result.blockWrites.some(({ id }) => id === step.id)) continue
        expect(tx.block.update).toHaveBeenCalledWith({
          where: { id: step.id },
          data: result.blockWrites.find(({ id }) => id === step.id)!.patch
        })
      }
      expectClearance(renderedBounds(saved, routes()))
      expect(result.actionWrites).toEqual([])
      expect(
        result.blockWrites.every(({ patch }) =>
          Object.keys(patch).every((field) => field === 'x' || field === 'y')
        )
      ).toBe(true)
      expect(saved.find(({ id }) => id === 'a')?.y).toEqual(
        saved.find(({ id }) => id === 'c')?.y
      )
      expect(Number(saved.find(({ id }) => id === 'd')?.y)).toBeGreaterThan(
        Number(saved.find(({ id }) => id === 'a')?.y)
      )
      const savedJourney = { ...journey, socialNodeX: -240, socialNodeY: -46 }
      readRows(saved, routes())
      expect(
        (
          await planStructure(tx, savedJourney, [
            { type: 'graph_auto_arrange' }
          ])
        ).blockWrites
      ).toEqual([])
      const undo = await planStructureHistory(
        tx,
        savedJourney,
        result.changes,
        'undo'
      )
      const restored = savedBlocks(saved, undo)
      expect(restored).toEqual(original)
      readRows(restored, routes())
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(savedBlocks(restored, redo)).toEqual(saved)
    })
  })

  describe('main path arrangement', () => {
    const fixture = (optionCount: number) => [
      row('a', 'StepBlock', null, 0, { nextBlockId: 'b', x: 0, y: -8 }),
      row('ac', 'CardBlock', 'a', 0),
      row('watch', 'ButtonBlock', 'ac', 0),
      row('b', 'StepBlock', null, 1, { nextBlockId: 'c', x: 0, y: 300 }),
      row('bc', 'CardBlock', 'b', 0),
      row('video', 'VideoBlock', 'bc', 0),
      row('c', 'StepBlock', null, 2, { x: 600, y: -8 }),
      row('cc', 'CardBlock', 'c', 0),
      row('question', 'RadioQuestionBlock', 'cc', 0),
      ...Array.from({ length: optionCount }, (_, index) =>
        row('choice_' + index, 'RadioOptionBlock', 'question', index)
      ),
      row('d', 'StepBlock', null, 3, { x: 600, y: 200 }),
      row('dc', 'CardBlock', 'd', 0)
    ]
    const routes = () => [
      action('watch', 'b'),
      { ...action('video', 'c'), parentStepId: 'b' },
      { ...action('choice_0', 'd'), parentStepId: 'c' }
    ]

    it.each([
      { coordinates: {}, expected: { x: 600, y: 233 } },
      { coordinates: { x: 600, y: 193 }, expected: { x: 600, y: 193 } }
    ])(
      'places a new reflection with automatic clearance or deliberate coordinates: $coordinates',
      async ({ coordinates, expected }) => {
        const blocks = fixture(3).filter(({ id }) => id !== 'd' && id !== 'dc')
        readRows(
          blocks,
          routes().filter(({ parentBlockId }) => parentBlockId !== 'choice_0')
        )
        const result = await plan([
          {
            type: 'step_add',
            key: 'reflection',
            cardKey: 'reflection_card',
            connection: 'none',
            ...coordinates,
            placement: { position: 'after', anchor: { id: 'c' } }
          },
          {
            type: 'action_set',
            block: { id: 'choice_0' },
            action: { kind: 'step', destination: { local: 'reflection' } }
          }
        ])
        expect(
          result.blockWrites.find(({ id }) => id === result.idMap.reflection)
            ?.create
        ).toMatchObject(expected)
        expect(
          result.blockWrites.filter(({ id }) => ['a', 'b', 'c'].includes(id))
        ).toEqual([])
      }
    )

    it('automatically places a video to the right when its predecessor default and button share the target', async () => {
      const blocks = fixture(3)
        .filter(({ id }) => id !== 'b' && id !== 'bc' && id !== 'video')
        .map((block) =>
          block.id === 'a' ? { ...block, nextBlockId: 'c' } : block
        )
      readRows(blocks, [action('watch', 'c'), routes()[2]])
      const result = await plan([
        {
          type: 'step_add',
          key: 'video_step',
          cardKey: 'video_card',
          placement: { position: 'after', anchor: { id: 'a' } },
          connection: { predecessor: { id: 'a' }, successor: { id: 'c' } },
          content: [{ key: 'new_video', content: { kind: 'video' } }]
        },
        {
          type: 'action_set',
          block: { id: 'watch' },
          action: { kind: 'step', destination: { local: 'video_step' } }
        }
      ])
      expect(
        result.blockWrites.find(({ id }) => id === result.idMap.video_step)
          ?.create
      ).toMatchObject({ x: 257, y: -8, nextBlockId: 'c' })
      expect(result.blockWrites.find(({ id }) => id === 'a')?.patch).toEqual({
        nextBlockId: result.idMap.video_step
      })
    })

    it('persists arrangement, repeats without changes, and restores saved positions through undo and redo', async () => {
      const original = fixture(3)
      readRows(original, routes())
      const result = await plan([{ type: 'graph_auto_arrange' }])
      await executeStructure(tx, result)
      expect(tx.block.update).toHaveBeenCalledWith({
        where: { id: 'b' },
        data: { x: 257, y: -8 }
      })
      const arranged = original.map((block) => ({
        ...block,
        ...result.blockWrites.find(({ id }) => id === block.id)?.patch
      }))
      expect(result.journeyPatch).toEqual({
        socialNodeX: -240,
        socialNodeY: -46
      })
      const arrangedJourney = {
        ...journey,
        socialNodeX: -240,
        socialNodeY: -46
      }
      readRows(arranged, routes())
      const repeated = await planStructure(tx, arrangedJourney, [
        { type: 'graph_auto_arrange' }
      ])
      expect(repeated.blockWrites).toEqual([])
      expect(repeated.changes).toEqual([])
      const undo = await planStructureHistory(
        tx,
        arrangedJourney,
        result.changes,
        'undo'
      )
      expect(undo.blockWrites.find(({ id }) => id === 'b')?.patch).toEqual({
        x: 0,
        y: 300
      })
      const restored = arranged.map((block) => ({
        ...block,
        ...undo.blockWrites.find(({ id }) => id === block.id)?.patch
      }))
      expect(restored).toEqual(original)
      readRows(restored, routes())
      const redo = await planStructureHistory(
        tx,
        journey,
        result.changes,
        'redo'
      )
      expect(
        restored.map((block) => ({
          ...block,
          ...redo.blockWrites.find(({ id }) => id === block.id)?.patch
        }))
      ).toEqual(arranged)
      expect(undo.actionWrites).toEqual([])
      expect(redo.actionWrites).toEqual([])
    })

    it('reserves the full primary path before placing multiple branches and their shared join', async () => {
      const blocks = fixture(3).map((block) =>
        block.id === 'c' || block.id === 'd'
          ? { ...block, nextBlockId: 'f' }
          : block
      )
      blocks.push(
        row('e', 'StepBlock', null, 4, { nextBlockId: 'f' }),
        row('ec', 'CardBlock', 'e', 0),
        row('f', 'StepBlock', null, 5),
        row('fc', 'CardBlock', 'f', 0)
      )
      readRows(blocks, [
        ...routes(),
        { ...action('choice_1', 'e'), parentStepId: 'c' }
      ])
      const result = await plan([{ type: 'graph_auto_arrange' }])
      expect(result.blockWrites.find(({ id }) => id === 'f')?.patch).toEqual({
        x: 771,
        y: -8
      })
      expect(result.blockWrites.find(({ id }) => id === 'd')?.patch).toEqual({
        x: 514,
        y: 233
      })
      expect(result.blockWrites.find(({ id }) => id === 'e')?.patch).toEqual({
        x: 514,
        y: 393
      })
      expect(result.actionWrites).toEqual([])
    })

    it('keeps text edits and explicit position commands independent of automatic arrangement', async () => {
      readRows(
        [
          ...fixture(3),
          row('text', 'TypographyBlock', 'ac', 1, { content: 'Before' })
        ],
        routes()
      )
      const text = await plan([
        { type: 'typography_set', blockId: 'text', content: 'After' }
      ])
      expect(text.blockWrites).toMatchObject([
        { id: 'text', patch: { content: 'After' } }
      ])
      expect(text.blockWrites).toHaveLength(1)
      const move = await plan([
        { type: 'step_position_set', step: { id: 'b' }, x: 1, y: 2 }
      ])
      expect(move.blockWrites).toMatchObject([
        { id: 'b', patch: { x: 1, y: 2 } }
      ])
      expect(move.blockWrites).toHaveLength(1)
      readRows(
        fixture(3).map((block) =>
          block.id === 'b' ? { ...block, x: 1, y: 2 } : block
        ),
        routes()
      )
      const undo = await planStructureHistory(tx, journey, move.changes, 'undo')
      expect(undo.blockWrites.find(({ id }) => id === 'b')?.patch).toEqual({
        x: 0,
        y: 300
      })
    })

    it.each([3, 6])(
      'rearranges saved video coordinates onto the main row with %s question rows',
      async (optionCount) => {
        readRows(fixture(optionCount), routes())
        const result = await plan([{ type: 'graph_auto_arrange' }])
        expect(result.blockWrites.find(({ id }) => id === 'b')?.patch).toEqual({
          x: 257,
          y: -8
        })
        expect(result.blockWrites.find(({ id }) => id === 'c')?.patch).toEqual({
          x: 514
        })
        expect(result.blockWrites.find(({ id }) => id === 'd')?.patch).toEqual({
          x: 514,
          y: -8 + 119 + optionCount * 27 + 41
        })
        expect(result.actionWrites).toEqual([])
        expect(
          result.blockWrites.every(({ patch }) =>
            Object.keys(patch).every((field) => field === 'x' || field === 'y')
          )
        ).toBe(true)
      }
    )
  })

  it('arranges with shared bounds and resets only persisted social coordinates', async () => {
    const result = await plan([{ type: 'graph_auto_arrange' }])
    expect(result.journeyPatch).toEqual({ socialNodeX: -240, socialNodeY: -46 })
    expect(result.blockWrites.find((write) => write.id === 'a')?.patch).toEqual(
      {
        x: 0,
        y: -8
      }
    )
    expect(result.blockWrites.find((write) => write.id === 'b')?.patch).toEqual(
      {
        x: 257,
        y: -8
      }
    )
    expect(result.actionWrites).toEqual([])
    expect(
      result.blockWrites.every((write) =>
        Object.keys(write.patch).every(
          (field) => field === 'x' || field === 'y'
        )
      )
    ).toBe(true)
  })

  it('undoes a mixed typography color edit without replacing newer unrelated settings', async () => {
    const result = await plan([
      { type: 'typography_set', blockId: 'text', color: '#abcdef' },
      { type: 'step_position_set', step: { id: 'a' }, x: 3, y: 4 }
    ])
    const current = base().map((block) =>
      block.id === 'text'
        ? {
            ...block,
            settings: { color: '#abcdef', tracking: 'new human setting' }
          }
        : block.id === 'a'
          ? { ...block, x: 3, y: 4 }
          : block
    )
    readRows(current, [action('yes', 'b'), action('no', 'c')])
    const undo = await planStructureHistory(tx, journey, result.changes, 'undo')
    expect(
      undo.blockWrites.find((write) => write.id === 'text')?.patch.settings
    ).toEqual({ color: '#123456', tracking: 'new human setting' })
  })

  it('rejects undo after an affected action owner Card is moved to another Step', async () => {
    const result = await plan([
      {
        type: 'action_set',
        block: { id: 'yes' },
        action: { kind: 'step', destination: { id: 'c' } }
      }
    ])
    const current = base().map((block) =>
      block.id === 'ac' ? { ...block, parentBlockId: 'b' } : block
    )
    readRows(current, [action('yes', 'c'), action('no', 'c')])
    await expect(
      planStructureHistory(tx, journey, result.changes, 'undo')
    ).rejects.toThrow('HISTORY_CONFLICT')
  })

  it('refuses undo that would hide a new human route on created content', async () => {
    const result = await plan([
      {
        type: 'step_add',
        key: 'new',
        cardKey: 'card',
        placement: end,
        content: [{ key: 'button', content: { kind: 'button' } }]
      }
    ])
    const current = [
      ...base(),
      ...result.blockWrites
        .filter((write) => write.create)
        .map((write) => write.create!)
    ]
    readRows(current, [
      action('yes', 'b'),
      action('no', 'c'),
      action(result.idMap.button, 'a')
    ])
    await expect(
      planStructureHistory(tx, journey, result.changes, 'undo')
    ).rejects.toThrow('HISTORY_CONFLICT')
  })

  it('refuses deletion redo from legacy descriptors without an action snapshot', async () => {
    const saved = await plan([{ type: 'step_remove', step: { id: 'b' } }])
    for (const change of saved.changes[0].blocks) delete change.removalAction
    await expect(
      planStructureHistory(tx, journey, saved.changes, 'redo')
    ).rejects.toThrow('HISTORY_UNAVAILABLE')
  })

  it('rejects untrusted history descriptors instead of accepting hidden Host fields', async () => {
    const result = await plan([
      { type: 'step_position_set', step: { id: 'a' }, x: 3, y: 4 }
    ])
    const descriptor = { ...result.changes[0], hostId: 'foreign' }
    await expect(
      planStructureHistory(tx, journey, [descriptor], 'undo')
    ).rejects.toThrow('HISTORY_UNAVAILABLE')
  })
})
