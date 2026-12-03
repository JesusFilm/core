import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'
import { saveAdminContent, upsertAdminAction } from './adminJourneySaves'

describe('ordinary Admin save capture', () => {
  it('captures adding a block and later updating that same block as two actions', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.journeyAdminAction.createMany.mockResolvedValue({ count: 1 })
    tx.block.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ journeyId: 'direct', content: 'new' } as never)
      .mockResolvedValueOnce({ journeyId: 'direct', content: 'new' } as never)
      .mockResolvedValueOnce({
        journeyId: 'direct',
        content: 'updated'
      } as never)
    for (const key of ['add', 'update'])
      await adminActionScope.run(key, () =>
        saveAdminContent(
          tx,
          { entity: 'block', id: 'same-block' },
          async () => undefined
        )
      )
    expect(tx.journeySaveCounts.update).toHaveBeenCalledTimes(2)
    expect(
      tx.journeyAdminAction.createMany.mock.calls.map(([args]) => args?.data)
    ).toEqual([
      { journeyId: 'direct', actionHash: 'add' },
      { journeyId: 'direct', actionHash: 'update' }
    ])
  })

  it('counts persisted content on its direct owner and transaction', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.block.findUnique
      .mockResolvedValueOnce({
        journeyId: 'direct',
        content: 'before'
      } as never)
      .mockResolvedValueOnce({ journeyId: 'direct', content: 'after' } as never)
    const write = vi.fn().mockResolvedValue('saved')
    await expect(
      saveAdminContent(tx, { entity: 'block', id: 'text' }, write)
    ).resolves.toBe('saved')
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['direct', 1n, 0n])
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      write.mock.invocationCallOrder[0]
    )
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$executeRaw.mock.invocationCallOrder[0]
    )
    expect(tx.journeyRevision.update).not.toHaveBeenCalled()
  })

  it('ignores timestamps, export order and structurally equal JSON', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.block.findUnique
      .mockResolvedValueOnce({
        journeyId: 'direct',
        settings: { color: 'red', nested: { x: 1 } },
        updatedAt: new Date(0),
        exportOrder: 1,
        action: { url: 'same', updatedAt: new Date(0) }
      } as never)
      .mockResolvedValueOnce({
        journeyId: 'direct',
        settings: { nested: { x: 1 }, color: 'red' },
        updatedAt: new Date(1),
        exportOrder: 2,
        action: { url: 'same', updatedAt: new Date(1) }
      } as never)
    await saveAdminContent(
      tx,
      { entity: 'block', id: 'text' },
      async () => undefined
    )
    expect(tx.$executeRaw).not.toHaveBeenCalled()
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
    const tx = mockDeep<PrismaClient>()
    tx.journey.findUnique
      .mockResolvedValueOnce({ title: 'same', [field]: 'before' } as never)
      .mockResolvedValueOnce({ title: 'same', [field]: 'after' } as never)
    await saveAdminContent(
      tx,
      { journeyId: 'direct', entity: 'journey', id: 'direct' },
      async () => undefined
    )
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  it.each([
    'title',
    'themeMode',
    'hostId',
    'showChatButtons',
    'primaryImageBlockId'
  ])('includes journey content field %s', async (field) => {
    const tx = mockDeep<PrismaClient>()
    tx.journey.findUnique
      .mockResolvedValueOnce({ [field]: 'before' } as never)
      .mockResolvedValueOnce({ [field]: 'after' } as never)
    await saveAdminContent(
      tx,
      { journeyId: 'direct', entity: 'journey', id: 'direct' },
      async () => undefined
    )
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['direct', 1n, 0n])
  })

  it.each(['journeyTheme', 'chatButton'] as const)(
    'captures %s changes',
    async (entity) => {
      const tx = mockDeep<PrismaClient>()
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
      await saveAdminContent(
        tx,
        { entity, id: 'presentation' },
        async () => undefined
      )
      expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['direct', 1n, 0n])
    }
  )

  it.each([
    ['direct', 'destination', 'same', 'same', ['direct', 'destination']],
    ['direct', 'destination', 'before', 'after', ['direct', 'destination']],
    ['direct', 'direct', 'before', 'after', ['direct']],
    ['direct', 'direct', 'same', 'same', []],
    [null, 'direct', null, 'new', ['direct']],
    ['direct', null, 'old', null, ['direct']]
  ])(
    'captures chat owners %s to %s with link %s to %s',
    async (beforeOwner, afterOwner, beforeLink, afterLink, expectedOwners) => {
      const tx = mockDeep<PrismaClient>()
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
      const write = vi.fn().mockResolvedValue('saved')

      await expect(
        saveAdminContent(tx, { entity: 'chatButton', id: 'chat' }, write)
      ).resolves.toBe('saved')

      expect(tx.$executeRaw.mock.calls.map((call) => call.slice(1))).toEqual(
        expectedOwners.map((journeyId) => [journeyId, 1n, 0n])
      )
      for (const captureOrder of tx.$executeRaw.mock.invocationCallOrder) {
        expect(captureOrder).toBeGreaterThan(write.mock.invocationCallOrder[0])
      }
    }
  )

  it('preserves the explicit action owner when its destination changes', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.findUnique
      .mockResolvedValueOnce({
        journeyId: 'old-destination',
        url: 'before'
      } as never)
      .mockResolvedValueOnce({
        journeyId: 'new-destination',
        url: 'after'
      } as never)

    await saveAdminContent(
      tx,
      { journeyId: 'direct', entity: 'action', id: 'button' },
      async () => undefined
    )

    expect(tx.$executeRaw.mock.calls.map((call) => call.slice(1))).toEqual([
      ['direct', 1n, 0n]
    ])
  })

  it('does not capture a failed write or inherit attribution on a later transaction', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.block.findUnique.mockResolvedValue({
      journeyId: 'direct',
      content: 'before'
    } as never)
    await expect(
      saveAdminContent(tx, { entity: 'block', id: 'text' }, async () => {
        throw new Error('rollback')
      })
    ).rejects.toThrow('rollback')
    await tx.block.update({
      where: { id: 'text' },
      data: { content: 'background' }
    })
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  const args = {
    where: { parentBlockId: 'button' },
    create: { parentBlock: { connect: { id: 'button' } }, url: 'new' },
    update: { url: 'new' }
  }

  it('counts a first action insert on the source journey rather than its destination', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.createMany.mockResolvedValue({ count: 1 })
    tx.action.findUniqueOrThrow.mockResolvedValue({
      parentBlockId: 'button',
      journeyId: 'destination',
      url: 'new'
    } as never)
    await upsertAdminAction(tx, 'direct', args)
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['direct', 1n, 0n])
    expect(tx.action.upsert).not.toHaveBeenCalled()
  })

  it('compares the existing action after a concurrent first insert wins the unique key', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.createMany.mockResolvedValue({ count: 0 })
    tx.action.findUnique.mockResolvedValue({
      parentBlockId: 'button',
      url: 'new'
    } as never)
    await upsertAdminAction(tx, 'direct', args)
    expect(tx.action.upsert).toHaveBeenCalledWith(args)
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  it('ignores cleanup of inactive action defaults on an identical link save', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.createMany.mockResolvedValue({ count: 0 })
    tx.action.findUnique
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'new',
        contactAction: 'call'
      } as never)
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'new',
        contactAction: null
      } as never)
    await upsertAdminAction(tx, 'direct', args)
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  it('captures authored parent-step changes on link actions', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.findUnique
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'new',
        parentStepId: 'before'
      } as never)
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        url: 'new',
        parentStepId: 'after'
      } as never)
    await saveAdminContent(
      tx,
      { journeyId: 'direct', entity: 'action', id: 'button' },
      async () => undefined
    )
    expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['direct', 1n, 0n])
  })

  it('treats the phone call default and its null fallback as equal', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.findUnique
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        phone: '+1234567890',
        contactAction: 'call'
      } as never)
      .mockResolvedValueOnce({
        parentBlockId: 'button',
        phone: '+1234567890',
        contactAction: null
      } as never)
    await saveAdminContent(
      tx,
      { journeyId: 'direct', entity: 'action', id: 'button' },
      async () => undefined
    )
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })
})
