import { mockDeep } from 'vitest-mock-extended'

import type { PrismaClient } from '@core/prisma/journeys/client'

import { adminActionScope } from './adminActionScope'
import { saveAdminContent, upsertAdminAction } from './adminJourneySaves'

describe('ordinary Admin save capture', () => {
  it('saves a block and a later update without writing totals or consuming action keys', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.block.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ journeyId: 'direct', content: 'new' } as never)
      .mockResolvedValueOnce({ journeyId: 'direct', content: 'new' } as never)
      .mockResolvedValueOnce({
        journeyId: 'direct',
        content: 'updated'
      } as never)
    const write = vi.fn(async () => adminActionScope.getStore())
    for (const key of ['add', 'update']) {
      await expect(
        adminActionScope.run(key, () =>
          saveAdminContent(tx, { entity: 'block', id: 'same-block' }, write)
        )
      ).resolves.toBe(key)
    }
    expect(write).toHaveBeenCalledTimes(2)
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(tx.journeySaveCounts.update).not.toHaveBeenCalled()
    expect(tx.journeyAdminAction.createMany).not.toHaveBeenCalled()
  })

  it('saves persisted content on its direct owner and transaction', async () => {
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
    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      write.mock.invocationCallOrder[0]
    )
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(
      tx.block.findUnique.mock.invocationCallOrder[1]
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
    expect(tx.$executeRaw).not.toHaveBeenCalled()
  })

  it.each(['journeyTheme', 'chatButton'] as const)(
    'saves %s changes without legacy writes',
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
      expect(tx.$executeRaw).not.toHaveBeenCalled()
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
    'saves chat owners %s to %s with link %s to %s',
    async (beforeOwner, afterOwner, beforeLink, afterLink) => {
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

      expect(write).toHaveBeenCalledOnce()
      expect(tx.chatButton.findUnique).toHaveBeenCalledTimes(2)
      expect(tx.$executeRaw).not.toHaveBeenCalled()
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

    expect(tx.$executeRaw).not.toHaveBeenCalled()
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

  it('returns a first action insert without touching legacy totals', async () => {
    const tx = mockDeep<PrismaClient>()
    tx.action.createMany.mockResolvedValue({ count: 1 })
    tx.action.findUniqueOrThrow.mockResolvedValue({
      parentBlockId: 'button',
      journeyId: 'destination',
      url: 'new'
    } as never)
    await expect(upsertAdminAction(tx, 'direct', args)).resolves.toMatchObject({
      parentBlockId: 'button',
      journeyId: 'destination',
      url: 'new'
    })
    expect(tx.$executeRaw).not.toHaveBeenCalled()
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

  it('saves authored parent-step changes on link actions', async () => {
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
    expect(tx.$executeRaw).not.toHaveBeenCalled()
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

  it.each([false, true])(
    'retains content change detection when changed=%s',
    async (changed) => {
      const tx = mockDeep<PrismaClient>()
      tx.block.findUnique
        .mockResolvedValueOnce({
          content: 'before',
          updatedAt: new Date(0)
        } as never)
        .mockResolvedValueOnce({
          content: changed ? 'after' : 'before',
          updatedAt: new Date(1)
        } as never)
      const save = saveAdminContent(
        tx,
        { entity: 'block', id: 'missing-owner' },
        async () => 'saved'
      )
      if (changed)
        await expect(save).rejects.toThrow(
          'Admin content save has no owning journey'
        )
      else await expect(save).resolves.toBe('saved')
      expect(tx.$executeRaw).not.toHaveBeenCalled()
    }
  )
})
