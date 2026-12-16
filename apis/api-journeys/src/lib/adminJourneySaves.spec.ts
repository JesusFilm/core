import { mockDeep } from 'vitest-mock-extended'

import type { Prisma, PrismaClient } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'
import { saveAdminContent, upsertAdminAction } from './adminJourneySaves'

function fixture() {
  const tx = mockDeep<PrismaClient>()
  const state = {
    keys: new Set<string>(),
    events: [] as Prisma.JourneyEditEventCreateManyInput[],
    block: null as { journeyId: string; content: string } | null,
    teamId: 'original-team'
  }
  tx.block.findUnique.mockImplementation(
    () => Promise.resolve(state.block) as never
  )
  tx.journey.findUniqueOrThrow.mockImplementation(
    () => Promise.resolve({ teamId: state.teamId }) as never
  )
  tx.journeyAdminAction.createMany.mockImplementation((args) => {
    const row = args!.data as Prisma.JourneyAdminActionCreateManyInput
    const key = JSON.stringify([row.journeyId, row.actionHash])
    if (state.keys.has(key)) return Promise.resolve({ count: 0 }) as never
    state.keys.add(key)
    return Promise.resolve({ count: 1 }) as never
  })
  tx.journeyEditEvent.createMany.mockImplementation((args) => {
    const rows = Array.isArray(args!.data) ? args!.data : [args!.data]
    state.events.push(...rows)
    return Promise.resolve({ count: rows.length }) as never
  })
  const action = <T>(
    actionHash: string,
    save: () => Promise<T>,
    kind?: 'undo' | 'redo',
    creatorId = 'current-creator'
  ) => adminActionScope.run({ actionHash, creatorId, kind }, save)
  const save = (content: string, journeyId = 'direct') =>
    saveAdminContent(tx, { entity: 'block', id: 'block' }, async () => {
      state.block = { journeyId, content }
      return content
    })
  const transaction = async <T>(write: () => Promise<T>) => {
    const before = structuredClone(state)
    try {
      return await write()
    } catch (error) {
      Object.assign(state, before)
      throw error
    }
  }
  return { tx, state, action, save, transaction }
}

describe('ordinary Admin committed saves', () => {
  it('captures a create and update sequence once per Command without a counter row', async () => {
    const { tx, state, action, save } = fixture()
    await action('command-1', async () => {
      await save('created')
      await save('updated')
    })
    await action('command-2', () => save('later'))
    expect(state.block?.content).toBe('later')
    expect(state.keys.size).toBe(2)
    expect(state.events).toEqual([
      {
        creatorId: 'current-creator',
        journeyId: 'direct',
        teamId: 'original-team',
        source: 'admin',
        kind: 'add'
      },
      {
        creatorId: 'current-creator',
        journeyId: 'direct',
        teamId: 'original-team',
        source: 'admin',
        kind: 'update'
      }
    ])
    expect(tx.journeySaveCounts.findUnique).not.toHaveBeenCalled()
    expect(tx.journeySaveCounts.upsert).not.toHaveBeenCalled()
  })

  it('keeps pre-cutover keys and suppresses replay even when the replay changes content', async () => {
    const { state, action, save } = fixture()
    state.keys.add(JSON.stringify(['direct', 'historical-hash']))
    await action('historical-hash', () => save('replayed'))
    expect(state.block?.content).toBe('replayed')
    expect(state.keys.size).toBe(1)
    expect(state.events).toEqual([])
  })

  it('accepts a shared action once for each directly edited journey', async () => {
    const { state, action, save } = fixture()
    await action('shared-command', async () => {
      await save('one', 'first')
      await save('two', 'second')
      await save('three', 'first')
    })
    expect(state.events.map(({ journeyId }) => journeyId)).toEqual([
      'first',
      'second'
    ])
  })

  it('retains creator and at-edit team snapshots across later saves', async () => {
    const { state, action, save } = fixture()
    await action('first', () => save('one'))
    state.teamId = 'new-team'
    await action('second', () => save('two'), undefined, 'next-creator')
    expect(
      state.events.map(({ creatorId, teamId }) => ({ creatorId, teamId }))
    ).toEqual([
      { creatorId: 'current-creator', teamId: 'original-team' },
      { creatorId: 'next-creator', teamId: 'new-team' }
    ])
  })

  it('classifies successful Undo and Redo and preserves a no-op action for a later changed save', async () => {
    const { state, action, save } = fixture()
    await action('initial', () => save('before'))
    await action('undo', () => save('before'), 'undo')
    expect(state.keys.size).toBe(1)
    await action('undo', () => save('undone'), 'undo')
    await action('redo', () => save('before'), 'redo')
    expect(state.events.map(({ kind }) => kind)).toEqual([
      'add',
      'undo',
      'redo'
    ])
  })

  it.each(['event failure', 'later content failure'])(
    'rolls back content, accepted key and event together on %s',
    async (failure) => {
      const { tx, state, action, save, transaction } = fixture()
      if (failure === 'event failure')
        tx.journeyEditEvent.createMany.mockRejectedValueOnce(new Error(failure))
      await expect(
        transaction(() =>
          action('retryable', async () => {
            await save('failed')
            if (failure === 'later content failure') throw new Error(failure)
          })
        )
      ).rejects.toThrow(failure)
      expect(state).toMatchObject({ block: null, keys: new Set(), events: [] })
      await transaction(() => action('retryable', () => save('successful')))
      expect(state.keys.size).toBe(1)
      expect(state.events).toHaveLength(1)
    }
  )

  it('does not capture outside authenticated action scope or after a failed write', async () => {
    const { tx, state, save, action } = fixture()
    await save('background')
    await expect(
      action('failed', () =>
        saveAdminContent(tx, { entity: 'block', id: 'block' }, async () => {
          throw new Error('failed save')
        })
      )
    ).rejects.toThrow('failed save')
    expect(state.keys.size).toBe(0)
    expect(state.events).toEqual([])
  })

  it('ignores timestamps, export order, inactive action defaults and structurally equal JSON', async () => {
    const { tx, state, action } = fixture()
    tx.block.findUnique
      .mockResolvedValueOnce({
        journeyId: 'direct',
        settings: { color: 'red', nested: { x: 1 } },
        updatedAt: new Date(0),
        exportOrder: 1,
        action: { url: 'same', contactAction: 'call' }
      } as never)
      .mockResolvedValueOnce({
        journeyId: 'direct',
        settings: { nested: { x: 1 }, color: 'red' },
        updatedAt: new Date(1),
        exportOrder: 2,
        action: { url: 'same', contactAction: null }
      } as never)
    await action('no-op', () =>
      saveAdminContent(
        tx,
        { entity: 'block', id: 'block' },
        async () => undefined
      )
    )
    expect(state.keys.size).toBe(0)
    expect(state.events).toEqual([])
  })

  it.each([
    'aiEditingEnabled',
    'status',
    'teamId',
    'customizable',
    'slug',
    'custom1Label',
    'updatedAt',
    'strategySlug'
  ])('excludes journey management field %s', async (field) => {
    const { tx, state, action } = fixture()
    tx.journey.findUnique
      .mockResolvedValueOnce({ title: 'same', [field]: 'before' } as never)
      .mockResolvedValueOnce({ title: 'same', [field]: 'after' } as never)
    await action('management', () =>
      saveAdminContent(
        tx,
        { journeyId: 'direct', entity: 'journey', id: 'direct' },
        async () => undefined
      )
    )
    expect(state.events).toEqual([])
    expect(state.keys.size).toBe(0)
  })

  it.each([
    'title',
    'themeMode',
    'hostId',
    'showChatButtons',
    'primaryImageBlockId'
  ])('includes journey content field %s', async (field) => {
    const { tx, state, action } = fixture()
    tx.journey.findUnique
      .mockResolvedValueOnce({ [field]: 'before' } as never)
      .mockResolvedValueOnce({ [field]: 'after' } as never)
    await action('content', () =>
      saveAdminContent(
        tx,
        { journeyId: 'direct', entity: 'journey', id: 'direct' },
        async () => undefined
      )
    )
    expect(state.events).toEqual([
      expect.objectContaining({ journeyId: 'direct', kind: 'update' })
    ])
  })

  it.each(['journeyTheme', 'chatButton'] as const)(
    'captures persisted %s changes',
    async (entity) => {
      const { tx, state, action } = fixture()
      tx[entity].findUnique
        .mockResolvedValueOnce({
          journeyId: 'direct',
          link: 'before',
          headerFont: 'before'
        } as never)
        .mockResolvedValueOnce({
          journeyId: 'direct',
          link: 'after',
          headerFont: 'after'
        } as never)
      await action('presentation', () =>
        saveAdminContent(
          tx,
          { entity, id: 'presentation' },
          async () => undefined
        )
      )
      expect(state.events).toEqual([
        expect.objectContaining({ journeyId: 'direct', kind: 'update' })
      ])
    }
  )

  it.each([
    ['direct', 'destination', 'same', 'same'],
    ['direct', 'destination', 'before', 'after'],
    ['direct', 'direct', 'before', 'after'],
    ['direct', 'direct', 'same', 'same'],
    [null, 'direct', null, 'new'],
    ['direct', null, 'old', null]
  ])(
    'captures direct chat owners %s to %s with link %s to %s',
    async (beforeOwner, afterOwner, beforeLink, afterLink) => {
      const { tx, state, action } = fixture()
      tx.chatButton.findUnique
        .mockResolvedValueOnce(
          beforeOwner == null
            ? null
            : ({ journeyId: beforeOwner, link: beforeLink } as never)
        )
        .mockResolvedValueOnce(
          afterOwner == null
            ? null
            : ({ journeyId: afterOwner, link: afterLink } as never)
        )
      await action('chat', () =>
        saveAdminContent(
          tx,
          { entity: 'chatButton', id: 'chat' },
          async () => undefined
        )
      )
      const expectedOwners =
        beforeOwner === afterOwner && beforeLink === afterLink
          ? []
          : [...new Set([beforeOwner, afterOwner].filter(Boolean))]
      expect(state.events.map(({ journeyId }) => journeyId)).toEqual(
        expectedOwners
      )
    }
  )

  it('attributes action destination changes only to the authorized parent journey', async () => {
    const { tx, state, action } = fixture()
    tx.action.findUnique
      .mockResolvedValueOnce({
        journeyId: 'old-destination',
        url: 'before'
      } as never)
      .mockResolvedValueOnce({
        journeyId: 'new-destination',
        url: 'after'
      } as never)
    await action('link', () =>
      saveAdminContent(
        tx,
        { journeyId: 'direct', entity: 'action', id: 'button' },
        async () => undefined
      )
    )
    expect(state.events).toEqual([
      expect.objectContaining({ journeyId: 'direct', kind: 'update' })
    ])
  })

  const args = {
    where: { parentBlockId: 'button' },
    create: { parentBlock: { connect: { id: 'button' } }, url: 'new' },
    update: { url: 'new' }
  }

  it('captures the first action insert and no event for a concurrent identical upsert', async () => {
    const { tx, state, action } = fixture()
    tx.action.createMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValue({ count: 0 })
    tx.action.findUniqueOrThrow.mockResolvedValue({
      parentBlockId: 'button',
      url: 'new'
    } as never)
    tx.action.findUnique.mockResolvedValue({
      parentBlockId: 'button',
      url: 'new'
    } as never)
    await action('first', () => upsertAdminAction(tx, 'direct', args))
    await action('second', () => upsertAdminAction(tx, 'direct', args))
    expect(state.events).toEqual([
      expect.objectContaining({ journeyId: 'direct', kind: 'add' })
    ])
  })

  it('captures authored parent-step changes but ignores the phone default fallback', async () => {
    const { tx, state, action } = fixture()
    tx.action.findUnique
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'same',
        parentStepId: 'before'
      } as never)
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'same',
        parentStepId: 'after'
      } as never)
    await action('step', () =>
      saveAdminContent(
        tx,
        { journeyId: 'direct', entity: 'action', id: 'button' },
        async () => undefined
      )
    )
    tx.action.findUnique
      .mockResolvedValueOnce({
        phone: '+1234567890',
        contactAction: 'call'
      } as never)
      .mockResolvedValueOnce({
        phone: '+1234567890',
        contactAction: null
      } as never)
    await action('phone', () =>
      saveAdminContent(
        tx,
        { journeyId: 'direct', entity: 'action', id: 'button' },
        async () => undefined
      )
    )
    expect(state.events).toHaveLength(1)
  })

  it.each([false, true])(
    'requires direct ownership only when persisted content changes=%s',
    async (changed) => {
      const { tx, state, action } = fixture()
      tx.block.findUnique
        .mockResolvedValueOnce({ content: 'before' } as never)
        .mockResolvedValueOnce({
          content: changed ? 'after' : 'before'
        } as never)
      const save = action('owner', () =>
        saveAdminContent(
          tx,
          { entity: 'block', id: 'missing-owner' },
          async () => 'saved'
        )
      )
      if (changed)
        await expect(save).rejects.toThrow(
          'Admin content save has no owning journey'
        )
      else await expect(save).resolves.toBe('saved')
      expect(state.events).toEqual([])
    }
  )
})
