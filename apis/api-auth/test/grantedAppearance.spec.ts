import { randomUUID } from 'node:crypto'
import { type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createLaunchDarklyClient } from '@core/shared/ui/getLaunchDarklyClient'
import { auth as firebaseAuth } from '@core/yoga/firebaseClient'

import {
  structureAuthUrl,
  structureFixture,
  structureJourneysUrl
} from './grantedStructureFixture'

vi.mock('@core/shared/ui/getLaunchDarklyClient', () => ({
  createLaunchDarklyClient: vi.fn()
}))
vi.mock('@core/yoga/firebaseClient', () => ({ auth: { getUser: vi.fn() } }))

describe('appearance through OAuth, MCP HTTP, gateway and the real Journeys store', () => {
  if (!structureAuthUrl || !structureJourneysUrl)
    throw new Error(
      'Run node tools/scripts/test-mcp-appearance.mjs with isolated issue databases'
    )
  let features = {
    websiteMode: true,
    editJourneyTrackingMetrics: true,
    aiChatEditor: false
  }
  let providerUnavailable = false
  let providerInitialized = true
  let flagStateValid = true
  let flagOverrides: Record<string, unknown> = {}
  let targetedActors = new Set(['alice'])
  let catalog = new Set(['529', '496'])
  let catalogUnavailable = false
  const catalogRequests: string[] = []
  const catalogServer = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const body = JSON.parse(Buffer.concat(chunks).toString()) as {
        variables: { id: string }
      }
      catalogRequests.push(body.variables.id)
      response.writeHead(catalogUnavailable ? 503 : 200, {
        'Content-Type': 'application/json'
      })
      response.end(
        JSON.stringify({
          data: {
            language: catalog.has(body.variables.id)
              ? { id: body.variables.id, bcp47: 'en' }
              : null
          }
        })
      )
    })()
  })
  let journeysEnv: { GATEWAY_URL: string }
  let originalGateway: string
  let originalJourneysKey: string | undefined

  beforeAll(async () => {
    originalJourneysKey = process.env.LAUNCH_DARKLY_SDK_KEY
    delete process.env.LAUNCH_DARKLY_SDK_KEY
    process.env.SKIP_ENV_VALIDATION = '1'
    /* eslint-disable @nx/enforce-module-boundaries -- Configure the controlled catalog HTTP participant. */
    journeysEnv = (
      await import(
        /* webpackChunkName: "appearance-catalog-env" */ '../../api-journeys/src/env'
      )
    ).env
    /* eslint-enable @nx/enforce-module-boundaries */
    originalGateway = journeysEnv.GATEWAY_URL
    await new Promise<void>((resolve) =>
      catalogServer.listen(0, '127.0.0.1', resolve)
    )
    journeysEnv.GATEWAY_URL = `http://127.0.0.1:${(catalogServer.address() as AddressInfo).port}/graphql`
  })

  afterAll(async () => {
    if (originalJourneysKey === undefined)
      delete process.env.LAUNCH_DARKLY_SDK_KEY
    else process.env.LAUNCH_DARKLY_SDK_KEY = originalJourneysKey
    journeysEnv.GATEWAY_URL = originalGateway
    await new Promise<void>((resolve) => catalogServer.close(() => resolve()))
  })

  const f = structureFixture({
    issue: process.env.STRUCTURE_TEST_ISSUE ?? '10561',
    startupTimeoutMs: 120000,
    useProductionFeatureGate: true
  })
  const journey = () =>
    f.journeys.journey.findUniqueOrThrow({ where: { id: f.journeyId } })
  const theme = () =>
    f.journeys.journeyTheme.findUnique({ where: { journeyId: f.journeyId } })
  const chats = () =>
    f.journeys.chatButton.findMany({
      where: { journeyId: f.journeyId },
      orderBy: { id: 'asc' }
    })
  async function snapshot() {
    return {
      ...(await f.snapshot()),
      theme: await theme(),
      chats: await chats(),
      history: await f.journeys.mcpEditHistory.findMany({
        where: { journeyId: f.journeyId },
        orderBy: { id: 'asc' }
      }),
      receipts: await f.journeys.mcpEditOperation.findMany({
        where: { journeyId: f.journeyId },
        orderBy: { id: 'asc' }
      })
    }
  }
  const denied = (
    result: Awaited<ReturnType<typeof f.edit>>,
    code = 'ACCESS_DENIED_OR_NOT_FOUND'
  ) => {
    expect(result.text).toContain(code)
    expect(result.json.result?.isError).toBe(true)
  }
  const trackingFields = [
    { suffix: 'ac', field: 'eventLabel' },
    { suffix: 'button', field: 'eventLabel' },
    { suffix: 'yes', field: 'eventLabel' },
    { suffix: 'video', field: 'eventLabel' },
    { suffix: 'video', field: 'endEventLabel' }
  ] as const

  beforeEach(() => {
    catalog = new Set(['529', '496'])
    catalogUnavailable = false
    catalogRequests.length = 0
    features = {
      websiteMode: true,
      editJourneyTrackingMetrics: true,
      aiChatEditor: false
    }
    providerUnavailable = false
    providerInitialized = true
    flagStateValid = true
    flagOverrides = {}
    targetedActors = new Set(['alice'])
    vi.mocked(firebaseAuth.getUser).mockImplementation(
      async (uid) =>
        ({
          uid,
          email: `${uid}@synthetic.example`,
          displayName: uid
        }) as Awaited<ReturnType<typeof firebaseAuth.getUser>>
    )
    vi.mocked(createLaunchDarklyClient).mockReturnValue({
      waitForInitialization: async () => undefined,
      initialized: () => providerInitialized,
      close: () => undefined,
      on: vi.fn(),
      allFlagsState: async (user: { key: string }) => {
        if (providerUnavailable)
          throw new Error('Controlled provider unavailable')
        return {
          valid: flagStateValid,
          toJSON: () =>
            targetedActors.has(user.key)
              ? { ...features, ...flagOverrides }
              : {}
        }
      }
    } as unknown as ReturnType<typeof createLaunchDarklyClient>)
  })

  it('refreshes actor-specific discovery and read capabilities without reauthorization', async () => {
    features.aiChatEditor = true
    const schema = (result: Awaited<ReturnType<typeof f.discover>>) =>
      JSON.stringify(
        result.result.tools.find((tool) => tool.name === 'journey_edit')!
          .inputSchema
      )
    expect(schema(await f.discover())).toContain('card_chat_set')
    expect(schema(await f.discover())).toContain('tracking_set')
    features.aiChatEditor = false
    features.editJourneyTrackingMetrics = false
    features.websiteMode = false
    const restricted = schema(await f.discover())
    expect(restricted).not.toContain('card_chat_set')
    expect(restricted).not.toContain('tracking_set')
    expect(restricted).not.toContain('menu_create')
    expect(restricted).toContain('typography_set')
    expect(restricted).toContain('journey_appearance_set')
    const page = (
      await f.call('journey_read', { journeyId: f.journeyId, view: 'settings' })
    ).json.result!.structuredContent!
    expect(page.availableFeatures).toEqual([])
    expect(page.commands).not.toContain('tracking_set')
    expect(page.allowedOperations).toContain('journey_edit')
    f.receipt(
      await f.edit(
        await f.input([
          {
            type: 'typography_set',
            blockId: f.id('heading'),
            content: 'Unrestricted'
          }
        ])
      )
    )
    const prohibited = await f.edit(
      await f.input([
        {
          type: 'tracking_set',
          block: { id: f.id('ac') },
          eventLabel: 'share'
        }
      ])
    )
    denied(prohibited)
    expect(prohibited.text).toContain('Refresh tools/list and journey_read')
    features.editJourneyTrackingMetrics = true
    expect(schema(await f.discover())).toContain('tracking_set')
  })

  it('isolates two authenticated users with the same journey on the real HTTP route', async () => {
    features.aiChatEditor = true
    await f.journeys.userTeam.upsert({
      where: {
        teamId_userId: { teamId: 'structure-team-alice', userId: 'bob' }
      },
      create: {
        teamId: 'structure-team-alice',
        userId: 'bob',
        role: 'manager'
      },
      update: { role: 'manager' }
    })
    await f.journeys.journeyProfile.upsert({
      where: { userId: 'bob' },
      create: { userId: 'bob', acceptedTermsAt: new Date() },
      update: { acceptedTermsAt: new Date() }
    })
    const bob = await f.consent('edit', 'bob')
    const aliceTools = await f.discover()
    const bobTools = await f.discover(bob)
    expect(JSON.stringify(aliceTools.result.tools)).toContain('card_chat_set')
    expect(JSON.stringify(bobTools.result.tools)).not.toContain('card_chat_set')
    expect(JSON.stringify(aliceTools.result.tools)).toContain('tracking_set')
    expect(JSON.stringify(bobTools.result.tools)).not.toContain('tracking_set')
    const [alicePage, bobPage] = await Promise.all([
      f.call('journey_read', { journeyId: f.journeyId, view: 'settings' }),
      f.call('journey_read', { journeyId: f.journeyId, view: 'settings' }, bob)
    ])
    expect(
      alicePage.json.result!.structuredContent!.availableFeatures
    ).toContain('aiChatEditor')
    expect(bobPage.json.result!.structuredContent!.availableFeatures).toEqual(
      []
    )
    const input = await f.input([
      {
        type: 'card_chat_set',
        blockId: f.id('ac'),
        enabled: true,
        collapse: true
      }
    ])
    denied(await f.edit(input, bob))
    f.receipt(await f.edit(input))
    const tracking = await f.input([
      {
        type: 'tracking_set',
        block: { id: f.id('ac') },
        eventLabel: 'share'
      }
    ])
    denied(await f.edit(tracking, bob))
    f.receipt(await f.edit(tracking))
    // Tracking is the source's only non-default gated configuration.
    await f.journeys.block.update({
      where: { id: f.id('ac') },
      data: { showAssistant: null, expandChatByDefault: null }
    })
    const beforeCopy = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'step_duplicate',
            source: { id: f.id('a') },
            key: 'copy',
            placement: { position: 'end' }
          }
        ]),
        bob
      )
    )
    expect(await snapshot()).toEqual(beforeCopy)
  })

  it('keeps View only and published journey capabilities below actor tracking approval', async () => {
    const view = await f.consent('view')
    expect(JSON.stringify((await f.discover(view)).result.tools)).not.toContain(
      'tracking_set'
    )
    const read = await f.call(
      'journey_read',
      { journeyId: f.journeyId, view: 'settings' },
      view
    )
    expect(read.json.result!.structuredContent!.commands).toEqual([])
    expect(
      read.json.result!.structuredContent!.allowedOperations
    ).not.toContain('journey_edit')
    denied(
      await f.edit(
        await f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share'
          }
        ]),
        view
      )
    )
    await f.journeys.journey.update({
      where: { id: f.journeyId },
      data: {
        status: 'published',
        publishedAt: new Date(),
        firstPublishedAt: new Date()
      }
    })
    const published = await f.call('journey_read', {
      journeyId: f.journeyId,
      view: 'settings'
    })
    expect(published.json.result!.structuredContent!.commands).toEqual([])
    expect(
      published.json.result!.structuredContent!.availableFeatures
    ).not.toContain('editJourneyTrackingMetrics')
  })

  it('retains chat guards and history eligibility with fresh final authorization', async () => {
    features.aiChatEditor = true
    const input = await f.input([
      {
        type: 'card_chat_set',
        blockId: f.id('ac'),
        enabled: true,
        collapse: true
      }
    ])
    const saved = f.receipt(await f.edit(input))
    features.aiChatEditor = false
    const history = (
      await f.call('journey_history', { journeyId: f.journeyId })
    ).json.result!.structuredContent!
    expect(history.undoEntryId).toBeNull()
    denied(await f.historyAction('undo', saved.historyId!))
    // Exact replay is recovery, and must not ask the provider to approve again.
    providerUnavailable = true
    expect(f.receipt(await f.edit(input))).toEqual(saved)
    providerUnavailable = false
    features.aiChatEditor = true
    expect(
      (await f.call('journey_history', { journeyId: f.journeyId })).json.result!
        .structuredContent!.undoEntryId
    ).toBe(saved.historyId)
    f.receipt(await f.historyAction('undo', saved.historyId!))
  })

  it('copies disabled chat settings without feature access and preserves both values', async () => {
    await f.journeys.block.update({
      where: { id: f.id('ac') },
      data: { showAssistant: false, expandChatByDefault: false }
    })
    const saved = f.receipt(
      await f.edit(
        await f.input([
          {
            type: 'step_duplicate',
            source: { id: f.id('a') },
            key: 'copy',
            placement: { position: 'end' }
          }
        ])
      )
    )
    const copiedCard = saved.duplicateIdMap![f.id('ac')]
    expect(
      await f.journeys.block.findUniqueOrThrow({ where: { id: copiedCard } })
    ).toMatchObject({ showAssistant: false, expandChatByDefault: false })
    f.receipt(await f.historyAction('undo', saved.historyId!))
    f.receipt(await f.historyAction('redo', saved.historyId!))
  })

  it('permits deletion of enabled chat but gates undo that restores it', async () => {
    await f.journeys.block.update({
      where: { id: f.id('ac') },
      data: { showAssistant: true, expandChatByDefault: true }
    })
    const saved = await f.save([
      { type: 'step_remove', step: { id: f.id('a') } }
    ])
    const before = await snapshot()
    const history = (
      await f.call('journey_history', { journeyId: f.journeyId })
    ).json.result!.structuredContent!
    expect(history.undoEntryId).toBeNull()
    denied(await f.historyAction('undo', saved.historyId!))
    expect(await snapshot()).toEqual(before)
    features.aiChatEditor = true
    f.receipt(await f.historyAction('undo', saved.historyId!))
    expect(
      await f.journeys.block.findUniqueOrThrow({ where: { id: f.id('ac') } })
    ).toMatchObject({
      deletedAt: null,
      showAssistant: true,
      expandChatByDefault: true
    })
    features.aiChatEditor = false
    f.receipt(await f.historyAction('redo', saved.historyId!))
  })

  it.each([
    { showAssistant: true, expandChatByDefault: false },
    { showAssistant: false, expandChatByDefault: true },
    { showAssistant: true, expandChatByDefault: true }
  ])(
    'gates copied descendants and same-batch sources without stripping %j',
    async (settings) => {
      await f.journeys.block.update({
        where: { id: f.id('ac') },
        data: settings
      })
      const input = await f.input([
        {
          type: 'typography_set',
          blockId: f.id('heading'),
          content: 'Atomic copy'
        },
        {
          type: 'step_duplicate',
          source: { id: f.id('a') },
          key: 'first',
          placement: { position: 'end' }
        },
        {
          type: 'step_duplicate',
          source: { local: 'first' },
          key: 'second',
          placement: { position: 'end' }
        }
      ])
      const before = await snapshot()
      denied(await f.edit(input))
      expect(await snapshot()).toEqual(before)
      features.aiChatEditor = true
      const saved = f.receipt(await f.edit(input))
      for (const key of ['first', 'second']) {
        const stepId = saved.idMap[key]
        expect(
          await f.journeys.block.findFirstOrThrow({
            where: { parentBlockId: stepId, typename: 'CardBlock' }
          })
        ).toMatchObject(settings)
      }
      features.aiChatEditor = false
      expect(f.receipt(await f.edit(input))).toEqual(saved)
      // Undo hides the copies; redo would restore their enabled chat.
      f.receipt(await f.historyAction('undo', saved.historyId!))
      const undone = await snapshot()
      const history = (
        await f.call('journey_history', { journeyId: f.journeyId })
      ).json.result!.structuredContent!
      expect(history.redoEntryId).toBeNull()
      expect(history.entries).toContainEqual(
        expect.objectContaining({ entryId: saved.historyId, eligible: false })
      )
      denied(await f.historyAction('redo', saved.historyId!))
      expect(await snapshot()).toEqual(undone)
      features.aiChatEditor = true
      f.receipt(await f.historyAction('redo', saved.historyId!))
    }
  )

  it('preserves unchanged enabled legacy chat through unrelated mixed edits and history', async () => {
    const settings = { showAssistant: true, expandChatByDefault: true }
    await f.journeys.block.update({ where: { id: f.id('ac') }, data: settings })
    const saved = await f.save([
      {
        type: 'typography_set',
        blockId: f.id('heading'),
        content: 'Unrelated text'
      },
      { type: 'card_set', blockId: f.id('ac'), backgroundColor: '#123456' },
      { type: 'step_position_set', step: { id: f.id('a') }, x: 250, y: 100 }
    ])
    for (const direction of ['undo', 'redo'] as const) {
      f.receipt(await f.historyAction(direction, saved.historyId!))
      expect(
        await f.journeys.block.findUniqueOrThrow({ where: { id: f.id('ac') } })
      ).toMatchObject(settings)
    }
  })

  it.each([
    'missing',
    'invalid',
    'invalid-state',
    'uninitialized',
    'evaluation-failure'
  ])(
    'denies chat on %s evaluation through MCP without content effects',
    async (failure) => {
      features.aiChatEditor = true
      if (failure === 'missing') flagOverrides.aiChatEditor = undefined
      if (failure === 'invalid') flagOverrides.aiChatEditor = 'true'
      if (failure === 'invalid-state') flagStateValid = false
      if (failure === 'uninitialized') providerInitialized = false
      if (failure === 'evaluation-failure') providerUnavailable = true
      expect(JSON.stringify((await f.discover()).result.tools)).not.toContain(
        'card_chat_set'
      )
      const before = await snapshot()
      const result = await f.edit(
        await f.input([
          {
            type: 'card_chat_set',
            blockId: f.id('ac'),
            enabled: true,
            collapse: false
          }
        ])
      )
      denied(result)
      expect(result.text).toContain('Refresh tools/list and journey_read')
      expect(await snapshot()).toEqual(before)
    }
  )

  it('rechecks copied chat after acceptance and rolls back the entire mixed batch on access loss', async () => {
    await f.journeys.block.update({
      where: { id: f.id('ac') },
      data: { showAssistant: true, expandChatByDefault: true }
    })
    features.aiChatEditor = true
    expect(JSON.stringify((await f.discover()).result.tools)).toContain(
      'card_chat_set'
    )
    const before = await snapshot()
    f.checkpoint = async (point) => {
      if (point === 'after_accept') features.aiChatEditor = false
    }
    denied(
      await f.edit(
        await f.input([
          {
            type: 'typography_set',
            blockId: f.id('heading'),
            content: 'Must roll back'
          },
          {
            type: 'step_duplicate',
            source: { id: f.id('a') },
            key: 'copy',
            placement: { position: 'end' }
          }
        ])
      )
    )
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    'view',
    'signed-out',
    'wrong-user',
    'foreign-journey',
    'revoked',
    'role-lost'
  ])('feature access does not authorize %s chat edits', async (failure) => {
    features.aiChatEditor = true
    const input = await f.input([
      {
        type: 'card_chat_set',
        blockId: f.id('ac'),
        enabled: true,
        collapse: false
      }
    ])
    const before = await snapshot()
    let token: string | undefined
    if (failure === 'view') {
      token = await f.consent('view')
      const page = (
        await f.call(
          'journey_read',
          { journeyId: f.journeyId, view: 'settings' },
          token
        )
      ).json.result!.structuredContent!
      expect(page.commands).not.toContain('card_chat_set')
    }
    if (failure === 'signed-out') token = ''
    if (failure === 'wrong-user') {
      targetedActors.add('bob')
      await f.journeys.userTeam.deleteMany({
        where: { teamId: 'structure-team-alice', userId: 'bob' }
      })
      token = await f.consent('edit', 'bob')
      expect(JSON.stringify((await f.discover(token)).result.tools)).toContain(
        'card_chat_set'
      )
    }
    if (failure === 'foreign-journey') input.journeyId = 'inaccessible-journey'
    if (failure === 'revoked')
      await f.auth.agentConnection.updateMany({
        where: { userId: 'alice' },
        data: { revokedAt: new Date() }
      })
    if (failure === 'role-lost')
      await f.journeys.userTeam.delete({
        where: {
          teamId_userId: { teamId: 'structure-team-alice', userId: 'alice' }
        }
      })
    const result = await f.edit(input, token)
    expect(result.json.result?.isError ?? Boolean(result.json.error)).toBe(true)
    expect(result.text).not.toContain('showAssistant')
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    'aiChatEditor',
    'websiteMode',
    'editJourneyTrackingMetrics'
  ] as const)(
    'denies %s reduction after coordinator acceptance with no content effects',
    async (feature) => {
      features[feature] = true
      const command =
        feature === 'aiChatEditor'
          ? {
              type: 'card_chat_set',
              blockId: f.id('ac'),
              enabled: true,
              collapse: true
            }
          : feature === 'websiteMode'
            ? { type: 'journey_appearance_set', website: true }
            : {
                type: 'tracking_set',
                block: { id: f.id('ac') },
                eventLabel: 'share'
              }
      const before = await snapshot()
      f.checkpoint = async (point) => {
        if (point === 'after_accept') features[feature] = false
      }
      denied(await f.edit(await f.input([command])))
      expect(await snapshot()).toEqual(before)
    }
  )

  it('denies gated work without the private MCP participant while unrelated edits and reads remain usable', async () => {
    const url = f.ownerConfig.authoringUrl
    f.ownerConfig.authoringUrl = undefined
    try {
      const before = await snapshot()
      denied(
        await f.edit(
          await f.input([
            {
              type: 'tracking_set',
              block: { id: f.id('ac') },
              eventLabel: 'share'
            }
          ])
        )
      )
      expect(await snapshot()).toEqual(before)
      f.receipt(
        await f.edit(
          await f.input([
            {
              type: 'typography_set',
              blockId: f.id('heading'),
              content: 'No flag dependency'
            }
          ])
        )
      )
      expect(
        (
          await f.call('journey_read', {
            journeyId: f.journeyId,
            view: 'settings'
          })
        ).json.result!.isError
      ).not.toBe(true)
    } finally {
      f.ownerConfig.authoringUrl = url
    }
  })

  it('releases authorized reads while targeting identity stalls', async () => {
    const identity = vi.mocked(firebaseAuth.getUser).getMockImplementation()!
    let release!: () => void
    let markStarted!: () => void
    const stalled = new Promise<void>((resolve) => (release = resolve))
    const started = new Promise<void>((resolve) => (markStarted = resolve))
    vi.mocked(firebaseAuth.getUser).mockImplementation(async (uid) => {
      markStarted()
      await stalled
      return identity(uid)
    })
    let result: Awaited<ReturnType<typeof f.call>> | undefined
    const pending = f
      .call('journey_read', { journeyId: f.journeyId, view: 'settings' })
      .then((response) => (result = response))
    try {
      await Promise.race([started, pending])
      await vi.waitFor(() => expect(result).toBeDefined(), {
        timeout: 2000,
        interval: 25
      })
      expect(result!.status, result!.text).toBe(200)
      expect(result!.json.result?.isError, result!.text).not.toBe(true)
      const page = result!.json.result!.structuredContent!
      expect(page.availableFeatures).toEqual([])
      expect(page.commands).not.toContain('tracking_set')
      expect(page.commands).toContain('typography_set')
      expect(result!.text).toContain('Synthetic structural draft')
    } finally {
      release()
      await pending
    }
  })

  it('fails closed on a provider outage without blocking unrelated reads or saves', async () => {
    providerUnavailable = true
    const before = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share'
          }
        ])
      )
    )
    expect(await snapshot()).toEqual(before)
    expect(
      (
        await f.call('journey_read', {
          journeyId: f.journeyId,
          view: 'outline'
        })
      ).json.result!.isError
    ).not.toBe(true)
    f.receipt(
      await f.edit(
        await f.input([
          {
            type: 'typography_set',
            blockId: f.id('heading'),
            content: 'Provider independent'
          }
        ])
      )
    )
  })

  it.each(['before planning', 'after acceptance'])(
    'denies a new gated write when a warmed SDK loses its stream %s, preserves unrestricted operations and recovers',
    async (timing) => {
      const realFactory = (
        await vi.importActual<
          typeof import('@core/shared/ui/getLaunchDarklyClient')
        >('@core/shared/ui/getLaunchDarklyClient')
      ).createLaunchDarklyClient
      let available = true
      let forwardedFailures = 0
      let rejectedConnections = 0
      const streams = new Set<ServerResponse>()
      const provider = createServer((_request, response) => {
        if (!available) {
          // Exercise a slow reconnect before planning, outside the write's
          // transport budget, so the default polling deadline cannot pass.
          setTimeout(
            () => {
              rejectedConnections += 1
              response.writeHead(503).end()
            },
            timing === 'before planning' ? 1250 : 0
          )
          return
        }
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        response.write(
          `event: put\ndata: ${JSON.stringify({
            path: '/',
            data: {
              flags: {
                editJourneyTrackingMetrics: {
                  key: 'editJourneyTrackingMetrics',
                  version: 1,
                  on: true,
                  variations: [false, true],
                  fallthrough: { variation: 1 }
                }
              },
              segments: {}
            }
          })}\n\n`
        )
        streams.add(response)
        response.on('close', () => streams.delete(response))
      })
      await new Promise<void>((resolve) =>
        provider.listen(0, '127.0.0.1', resolve)
      )
      const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
      const clients: ReturnType<typeof createLaunchDarklyClient>[] = []
      vi.mocked(createLaunchDarklyClient).mockImplementation((key, options) => {
        const sdk = realFactory(key, {
          ...options,
          streamUri: url,
          baseUri: url,
          eventsUri: url,
          sendEvents: false,
          diagnosticOptOut: true,
          streamInitialReconnectDelay: 0.01,
          logger: {
            ...options!.logger!,
            warn: (...args) => {
              options?.logger?.warn(...args)
              if (args.some((value) => String(value).includes('503')))
                forwardedFailures += 1
            }
          }
        })
        clients.push(sdk)
        return sdk
      })
      const loseStream = async () => {
        available = false
        for (const stream of streams) stream.end()
        await vi.waitFor(
          () => {
            expect(
              rejectedConnections,
              'fixture returned HTTP 503'
            ).toBeGreaterThan(0)
            expect(
              forwardedFailures,
              'SDK forwarded the HTTP 503 warning to the authoring authority'
            ).toBeGreaterThan(0)
          },
          { timeout: 15000, interval: 25 }
        )
      }
      const tracking = () =>
        f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share'
          }
        ])
      try {
        await vi.waitFor(
          async () =>
            expect(JSON.stringify(await f.discover())).toContain(
              'tracking_set'
            ),
          { timeout: 15000, interval: 25 }
        )
        expect(
          streams.size,
          'warmed SDK connected to the fixture'
        ).toBeGreaterThan(0)
        const input = await tracking()
        const before = await snapshot()
        if (timing === 'before planning') await loseStream()
        else
          f.checkpoint = async (point) => {
            if (point === 'after_accept') await loseStream()
          }
        denied(await f.edit(input))
        expect(await snapshot()).toEqual(before)
        f.checkpoint = undefined
        const read = await f.call('journey_read', {
          journeyId: f.journeyId,
          view: 'outline'
        })
        expect(read.status, read.text).toBe(200)
        expect(read.json.result?.isError, read.text).not.toBe(true)
        expect(read.json.result?.structuredContent?.availableFeatures).toEqual(
          []
        )
        f.receipt(
          await f.edit(
            await f.input([
              {
                type: 'typography_set',
                blockId: f.id('heading'),
                content: 'Stream independent'
              }
            ])
          )
        )
        available = true
        // The bounded read can return while a failed reconnect is still in
        // flight. Refresh until a new client has received the recovered flags.
        await vi.waitFor(
          async () =>
            expect(JSON.stringify(await f.discover())).toContain(
              'tracking_set'
            ),
          { timeout: 15000, interval: 25 }
        )
        f.receipt(await f.edit(await tracking()))
        expect((await f.snapshot()).revision).toBe(
          (BigInt(before.revision) + 2n).toString()
        )
      } finally {
        f.checkpoint = undefined
        for (const sdk of clients) sdk.close()
        provider.closeAllConnections()
        await new Promise<void>((resolve) => provider.close(() => resolve()))
      }
    }
  )

  it('rolls back a gated transaction whose final decision expires before commit', async () => {
    const before = await snapshot()
    f.checkpoint = async (point) => {
      if (point === 'before_commit')
        await new Promise((resolve) => setTimeout(resolve, 2100))
    }
    denied(
      await f.edit(
        await f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share'
          }
        ])
      )
    )
    expect(await snapshot()).toEqual(before)
  })

  it.each(['missing', 'tampered', 'reused-plan'] as const)(
    'rejects a %s trusted decision before any content write',
    async (failure) => {
      const originalFetch = fetch
      let planningDecision: unknown
      vi.stubGlobal(
        'fetch',
        async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
          if (
            typeof url !== 'string' ||
            url !== f.ownerConfig.authoringUrl ||
            typeof init?.body !== 'string'
          )
            return originalFetch(url, init)
          const plan = JSON.parse(init.body) as { phase: string }
          if (failure === 'missing') return Response.json({})
          if (failure === 'reused-plan' && plan.phase === 'commit')
            return Response.json(planningDecision)
          const response = await originalFetch(url, init)
          const decision = (await response.json()) as Record<string, unknown>
          planningDecision = decision
          return Response.json(
            failure === 'tampered'
              ? { ...decision, signature: 'a'.repeat(64) }
              : decision
          )
        }
      )
      try {
        const before = await snapshot()
        denied(
          await f.edit(
            await f.input([
              {
                type: 'tracking_set',
                block: { id: f.id('ac') },
                eventLabel: 'share'
              }
            ])
          )
        )
        expect(await snapshot()).toEqual(before)
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('refuses incompatible contract versions before gated effects', async () => {
    const originalFetch = fetch
    vi.stubGlobal(
      'fetch',
      async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (typeof init?.body !== 'string') return originalFetch(url, init)
        const body = JSON.parse(init.body) as {
          stage?: string
          authoringContractVersion?: string
        }
        // An older MCP can send a valid request through the new gateway but has
        // no versioned authoring contract. The owner still refuses gated effects.
        if (body.stage === 'read') delete body.authoringContractVersion
        return originalFetch(url, { ...init, body: JSON.stringify(body) })
      }
    )
    try {
      const before = await snapshot()
      denied(
        await f.edit(
          await f.input([
            {
              type: 'tracking_set',
              block: { id: f.id('ac') },
              eventLabel: 'share'
            }
          ])
        )
      )
      expect(await snapshot()).toEqual(before)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the final owning permission check authoritative for projected history output', async () => {
    const saved = await f.save([
      { type: 'tracking_set', block: { id: f.id('ac') }, eventLabel: 'share' }
    ])
    let preparations = 0
    f.checkpoint = async (point) => {
      if (point !== 'execution_prepared' || ++preparations !== 2) return
      await f.journeys.userTeam.delete({
        where: {
          teamId_userId: { teamId: 'structure-team-alice', userId: 'alice' }
        }
      })
    }
    const result = await f.call('journey_history', { journeyId: f.journeyId })
    expect(result.status).toBe(500)
    expect(result.text).not.toContain(saved.historyId)
    expect(result.text).not.toContain('Structure edit')
  })

  it.each(['aiChatEditor', 'editJourneyTrackingMetrics'] as const)(
    'derives %s requirements from the actual copied descendants',
    async (feature) => {
      await f.journeys.block.update({
        where: { id: f.id('ac') },
        data:
          feature === 'aiChatEditor'
            ? { showAssistant: true }
            : { eventLabel: 'share' }
      })
      features[feature] = false
      const input = await f.input([
        {
          type: 'step_duplicate',
          source: { id: f.id('a') },
          key: 'copy',
          placement: { position: 'end' }
        }
      ])
      const before = await snapshot()
      denied(await f.edit(input))
      expect(await snapshot()).toEqual(before)
      features[feature] = true
      f.receipt(await f.edit(input))
    }
  )

  it('rejects an unknown language without changing content, revision or history', async () => {
    const before = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'journey_details_set',
            title: 'Must roll back',
            languageId: 'unknown-language'
          }
        ])
      ),
      'VALIDATION_FAILED'
    )
    expect(await snapshot()).toEqual(before)
    expect(catalogRequests).toContain('unknown-language')
  })

  it('fails closed on catalog outage and retries the same key after recovery', async () => {
    const before = await snapshot()
    const input = await f.input([
      { type: 'journey_details_set', languageId: '496' }
    ])
    catalogUnavailable = true
    denied(await f.call('journey_edit', input), 'DEPENDENCY_UNAVAILABLE')
    expect(await snapshot()).toEqual(before)
    catalogUnavailable = false
    f.receipt(await f.call('journey_edit', input))
    expect((await journey()).languageId).toBe('496')
  })

  it('validates history language targets and preserves exact replay without another catalog lookup', async () => {
    const input = await f.input([
      { type: 'journey_details_set', languageId: '496' }
    ])
    const saved = f.receipt(await f.call('journey_edit', input))
    const lookups = catalogRequests.length
    catalog.clear()
    expect(f.receipt(await f.call('journey_edit', input))).toEqual(saved)
    expect(catalogRequests).toHaveLength(lookups)
    const before = await snapshot()
    denied(await f.historyAction('undo', saved.historyId!), 'VALIDATION_FAILED')
    expect(await snapshot()).toEqual(before)
    catalog.add('529')
    f.receipt(await f.historyAction('undo', saved.historyId!))
    const undone = await snapshot()
    denied(await f.historyAction('redo', saved.historyId!), 'VALIDATION_FAILED')
    expect(await snapshot()).toEqual(undone)
    catalog.add('496')
    f.receipt(await f.historyAction('redo', saved.historyId!))
    expect((await journey()).languageId).toBe('496')
  })

  it('reads the current language catalog after preflight and rejects a withdrawn target before acceptance', async () => {
    const before = await snapshot()
    f.checkpoint = async (point) => {
      if (point === 'before_accept') catalog.delete('496')
    }
    denied(
      await f.edit(
        await f.input([{ type: 'journey_details_set', languageId: '496' }])
      ),
      'VALIDATION_FAILED'
    )
    expect(await snapshot()).toEqual(before)
  })

  const cases = [
    {
      command: {
        type: 'journey_details_set',
        title: 'An updated title',
        description: null,
        languageId: '496'
      },
      expected: {
        title: 'An updated title',
        description: null,
        languageId: '496'
      }
    },
    {
      command: {
        type: 'journey_social_set',
        seoTitle: 's'.repeat(49),
        seoDescription: 'd'.repeat(179)
      },
      expected: { seoTitle: 's'.repeat(49), seoDescription: 'd'.repeat(179) }
    },
    {
      command: { type: 'journey_appearance_set', displayTitle: '' },
      expected: { displayTitle: '' }
    },
    {
      command: { type: 'journey_appearance_set', displayTitle: null },
      expected: { displayTitle: null }
    },
    {
      command: {
        type: 'journey_appearance_set',
        showShareButton: true,
        showLikeButton: true,
        showDislikeButton: true
      },
      expected: {
        showShareButton: true,
        showLikeButton: true,
        showDislikeButton: true
      }
    },
    {
      command: { type: 'journey_appearance_set', website: true },
      expected: { website: true }
    }
  ]

  it.each(cases)(
    'updates supported metadata and appearance, replays and restores safely: $command',
    async ({ command, expected }) => {
      await f.journeys.journey.update({
        where: { id: f.journeyId },
        data: {
          description: 'Prior description',
          displayTitle: 'Prior title',
          seoDescription: 'Prior social description'
        }
      })
      const before = await journey()
      const input = await f.input([command])
      const receipt = f.receipt(await f.edit(input))
      expect(await journey()).toMatchObject(expected)
      expect(f.receipt(await f.edit(input))).toEqual(receipt)
      const admin = await f.adminRead(
        'title description language { id } seoTitle seoDescription displayTitle website showShareButton showLikeButton showDislikeButton'
      )
      expect(admin.errors).toBeUndefined()
      expect(admin.data?.adminJourney).toMatchObject(
        Object.fromEntries(
          Object.entries(expected).filter(([key]) => key !== 'languageId')
        )
      )
      const settings = await f.call('journey_read', {
        journeyId: f.journeyId,
        view: 'settings'
      })
      expect(settings.text).toContain('settings')
      const host = await f.journeys.host.create({
        data: { teamId: before.teamId, title: 'Human changed Host' }
      })
      await f.journeys.journey.update({
        where: { id: f.journeyId },
        data: {
          hostId: host.id,
          creatorDescription: 'Human creator',
          custom1Label: 'Human tracking label'
        }
      })
      f.receipt(await f.historyAction('undo', receipt.historyId!))
      const restored = await journey()
      for (const field of Object.keys(expected))
        expect(restored[field as keyof typeof restored]).toEqual(
          before[field as keyof typeof before]
        )
      expect(restored).toMatchObject({
        hostId: host.id,
        creatorDescription: 'Human creator',
        custom1Label: 'Human tracking label',
        slug: before.slug
      })
      f.receipt(await f.historyAction('redo', receipt.historyId!))
      expect(await journey()).toMatchObject({ ...expected, hostId: host.id })
    }
  )

  it('creates one owned font theme with stable replay/history IDs', async () => {
    const input = await f.input([
      {
        type: 'journey_fonts_set',
        headerFont: 'Oswald',
        bodyFont: 'Nunito',
        labelFont: 'Inter'
      }
    ])
    const receipt = f.receipt(await f.edit(input))
    const created = await theme()
    expect(created).toMatchObject({
      journeyId: f.journeyId,
      userId: 'alice',
      headerFont: 'Oswald',
      bodyFont: 'Nunito',
      labelFont: 'Inter'
    })
    expect(f.receipt(await f.edit(input))).toEqual(receipt)
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await theme()).toBeNull()
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect(await theme()).toMatchObject({
      id: created!.id,
      createdAt: created!.createdAt
    })
    const admin = await f.adminRead(
      'journeyTheme { id headerFont bodyFont labelFont }'
    )
    expect(admin.errors).toBeUndefined()
    expect(admin.data?.adminJourney).toMatchObject({
      journeyTheme: { id: created!.id, headerFont: 'Oswald' }
    })
  })

  it('patches only requested font fields, preserving later body font and owner values', async () => {
    await f.journeys.journeyTheme.create({
      data: {
        journeyId: f.journeyId,
        userId: 'human',
        headerFont: null,
        bodyFont: 'Montserrat',
        labelFont: 'Inter'
      }
    })
    const receipt = await f.save([
      { type: 'journey_fonts_set', headerFont: 'Cinzel' }
    ])
    const updated = await theme()
    await f.journeys.journeyTheme.update({
      where: { id: updated!.id },
      data: { bodyFont: 'Nunito' }
    })
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await theme()).toMatchObject({
      id: updated!.id,
      userId: 'human',
      headerFont: null,
      bodyFont: 'Nunito',
      labelFont: 'Inter'
    })
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect(await theme()).toMatchObject({
      headerFont: 'Cinzel',
      bodyFont: 'Nunito'
    })
  })

  it('creates/removes/restores the complete seven-block menu and reference atomically', async () => {
    for (const [index, suffix] of ['a', 'b', 'c'].entries())
      await f.journeys.block.update({
        where: { id: f.id(suffix) },
        data: { parentOrder: (index + 1) * 10 }
      })
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const input = await f.input([{ type: 'menu_create', key: 'menu' }])
    const receipt = f.receipt(await f.edit(input))
    const menuId = receipt.idMap.menu
    expect(Object.keys(receipt.idMap)).toHaveLength(7)
    expect((await journey()).menuStepBlockId).toBe(menuId)
    const admin = await f.adminRead('menuStepBlock { id }')
    expect(admin.errors).toBeUndefined()
    expect(admin.data?.adminJourney).toMatchObject({
      menuStepBlock: { id: menuId }
    })
    const blocks = await f.journeys.block.findMany({
      where: { id: { in: Object.values(receipt.idMap) } }
    })
    expect(
      blocks.find((block) => block.typename === 'StepBlock')
    ).toMatchObject({ parentOrder: 31 })
    expect(
      await f.journeys.block.findMany({
        where: {
          journeyId: f.journeyId,
          typename: 'StepBlock',
          deletedAt: null
        },
        orderBy: { parentOrder: 'asc' },
        select: { id: true, parentOrder: true }
      })
    ).toEqual([
      { id: f.id('a'), parentOrder: 10 },
      { id: f.id('b'), parentOrder: 20 },
      { id: f.id('c'), parentOrder: 30 },
      { id: menuId, parentOrder: 31 }
    ])
    expect(blocks.map((block) => block.typename).sort()).toEqual(
      [
        'StepBlock',
        'CardBlock',
        'TypographyBlock',
        'TypographyBlock',
        'ButtonBlock',
        'ButtonBlock',
        'ButtonBlock'
      ].sort()
    )
    expect(
      blocks
        .filter((row) => row.typename === 'ButtonBlock')
        .every(
          (row) =>
            row.startIconId === null &&
            row.endIconId === null &&
            row.submitEnabled === false
        )
    ).toBe(true)
    expect(
      blocks.find((row) => row.content === 'Helping people discover Jesus.')
    ).toMatchObject({ variant: 'subtitle2', align: 'center' })
    expect(f.receipt(await f.edit(input))).toEqual(receipt)
    const menuIcon = await f.save([
      { type: 'journey_appearance_set', menuButtonIcon: 'grid1' }
    ])
    f.receipt(await f.historyAction('undo', menuIcon.historyId!))
    f.receipt(await f.historyAction('redo', menuIcon.historyId!))
    await f.journeys.block.update({
      where: { id: f.id('a') },
      data: { nextBlockId: menuId }
    })
    const removed = await f.save([{ type: 'menu_remove' }])
    expect(removed.affectedLinks).toContainEqual({
      sourceBlockId: f.id('a'),
      kind: 'default',
      destinationStepId: menuId
    })
    expect((await journey()).menuStepBlockId).toBeNull()
    expect(
      await f.journeys.block.count({
        where: { id: { in: Object.values(receipt.idMap) }, deletedAt: null }
      })
    ).toBe(0)
    f.receipt(await f.historyAction('undo', removed.historyId!))
    expect((await journey()).menuStepBlockId).toBe(menuId)
    expect(
      await f.journeys.block.count({
        where: { id: { in: Object.values(receipt.idMap) }, deletedAt: null }
      })
    ).toBe(7)
    f.receipt(await f.historyAction('redo', removed.historyId!))
    expect((await journey()).menuStepBlockId).toBeNull()
  })

  it('undoes menu creation with the same IDs and conflicts on later descendant edits', async () => {
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const receipt = await f.save([{ type: 'menu_create', key: 'menu' }])
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect((await journey()).menuStepBlockId).toBeNull()
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    await f.journeys.block.update({
      where: { id: receipt.idMap['menu.heading'] },
      data: { content: 'Later human heading' }
    })
    const before = await snapshot()
    denied(
      await f.historyAction('undo', receipt.historyId!),
      'HISTORY_CONFLICT'
    )
    expect(await snapshot()).toEqual(before)
  })

  it('rejects menu insertion beyond the database Step-order bound without effects', async () => {
    await f.save([{ type: 'journey_appearance_set', website: true }])
    await f.journeys.block.update({
      where: { id: f.id('a') },
      data: { parentOrder: 2147483647 }
    })
    const before = await snapshot()
    denied(
      await f.edit(await f.input([{ type: 'menu_create', key: 'menu' }])),
      'VALIDATION_FAILED'
    )
    expect(await snapshot()).toEqual(before)
  })

  it('resolves forward menu references with a full-length batch key and stable descendant IDs', async () => {
    const key = 'm'.repeat(32)
    const input = await f.input([
      { type: 'journey_appearance_set', website: true },
      {
        type: 'step_default_set',
        step: { id: f.id('a') },
        destination: { local: key }
      },
      {
        type: 'typography_set',
        blockId: `$${key}.heading`,
        content: 'An owned menu heading'
      },
      { type: 'menu_create', key }
    ])
    const receipt = f.receipt(await f.edit(input))
    expect((await journey()).menuStepBlockId).toBe(receipt.idMap[key])
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ nextBlockId: receipt.idMap[key] })
    expect(
      await f.journeys.block.findUnique({
        where: { id: receipt.idMap[`${key}.heading`] }
      })
    ).toMatchObject({ content: 'An owned menu heading' })
    expect(f.receipt(await f.edit(input))).toEqual(receipt)
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await journey()).toMatchObject({
      website: false,
      menuStepBlockId: null
    })
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ nextBlockId: f.id('b') })
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect((await journey()).menuStepBlockId).toBe(receipt.idMap[key])
  })

  it('rejects an existing menu and a foreign menu reference without changing either journey', async () => {
    await f.save([
      { type: 'journey_appearance_set', website: true },
      { type: 'menu_create', key: 'menu' }
    ])
    let before = await snapshot()
    denied(
      await f.edit(await f.input([{ type: 'menu_create', key: 'duplicate' }])),
      'VALIDATION_FAILED'
    )
    expect(await snapshot()).toEqual(before)
    const foreignId = f.id('foreign-journey')
    const foreignStep = f.id('foreign-step')
    await f.journeys.journey.create({
      data: {
        id: foreignId,
        slug: foreignId,
        title: 'Foreign synthetic draft',
        languageId: '529',
        status: 'draft',
        team: { create: { title: 'Foreign synthetic team' } },
        blocks: {
          create: [
            { id: foreignStep, typename: 'StepBlock', parentOrder: 0 },
            {
              id: f.id('foreign-card'),
              typename: 'CardBlock',
              parentBlockId: foreignStep,
              parentOrder: 0
            }
          ]
        }
      }
    })
    await f.journeys.journey.update({
      where: { id: f.journeyId },
      data: { menuStepBlockId: foreignStep }
    })
    before = await snapshot()
    const foreign = await f.journeys.block.findMany({
      where: { journeyId: foreignId },
      orderBy: { id: 'asc' }
    })
    denied(await f.edit(await f.input([{ type: 'menu_remove' }])))
    expect(await snapshot()).toEqual(before)
    expect(
      await f.journeys.block.findMany({
        where: { journeyId: foreignId },
        orderBy: { id: 'asc' }
      })
    ).toEqual(foreign)
  })

  it.each(['menu', 'theme'] as const)(
    'rolls back a %s gesture after a child-write error, then permits retry',
    async (kind) => {
      await f.save([{ type: 'journey_appearance_set', website: true }])
      const input = await f.input(
        kind === 'menu'
          ? [
              { type: 'menu_create', key: 'menu' },
              { type: 'journey_fonts_set', bodyFont: 'Inter' }
            ]
          : [
              { type: 'journey_fonts_set', bodyFont: 'Inter' },
              {
                type: 'chat_button_add',
                key: 'chat',
                platform: 'custom',
                link: ''
              }
            ]
      )
      const before = await snapshot()
      let children = 0
      f.checkpoint = async (point) => {
        if (point === 'after_child' && ++children === (kind === 'menu' ? 3 : 1))
          throw new Error('controlled child failure')
      }
      expect((await f.edit(input)).json.result?.isError).toBe(true)
      expect(await snapshot()).toEqual(before)
      f.checkpoint = undefined
      f.receipt(await f.edit(input))
    }
  )

  it('adds, patches, clears and removes owned chat buttons with real inverses and a two-button limit', async () => {
    const receipt = await f.save([
      {
        type: 'chat_button_add',
        key: 'chat',
        platform: 'whatsApp',
        link: 'example.test/chat'
      }
    ])
    const id = receipt.idMap.chat
    expect(await chats()).toMatchObject([
      { id, link: 'https://example.test/chat' }
    ])
    const admin = await f.adminRead('chatButtons { id platform link }')
    expect(admin.errors).toBeUndefined()
    expect(admin.data?.adminJourney).toMatchObject({
      chatButtons: [
        { id, platform: 'whatsApp', link: 'https://example.test/chat' }
      ]
    })
    const changed = await f.save([
      { type: 'chat_button_set', chatButtonId: id, link: null }
    ])
    await f.journeys.chatButton.update({
      where: { id },
      data: { platform: 'telegram', customizable: true }
    })
    f.receipt(await f.historyAction('undo', changed.historyId!))
    expect(await chats()).toMatchObject([
      {
        id,
        platform: 'telegram',
        customizable: true,
        link: 'https://example.test/chat'
      }
    ])
    f.receipt(await f.historyAction('redo', changed.historyId!))
    expect(await chats()).toMatchObject([{ id, link: null }])
    await f.save([
      { type: 'chat_button_add', key: 'second', platform: null, link: '' }
    ])
    const before = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'chat_button_add',
            key: 'third',
            platform: 'custom',
            link: ''
          }
        ])
      ),
      'VALIDATION_FAILED'
    )
    expect(await snapshot()).toEqual(before)
    const removed = await f.save([
      { type: 'chat_button_remove', chatButtonId: id }
    ])
    f.receipt(await f.historyAction('undo', removed.historyId!))
    expect(await chats()).toHaveLength(2)
    f.receipt(await f.historyAction('redo', removed.historyId!))
    expect(await chats()).toHaveLength(1)
    denied(
      await f.edit(
        await f.input([
          { type: 'chat_button_set', chatButtonId: 'foreign', link: '' }
        ])
      )
    )
  })

  it.each(trackingFields)(
    'requires current tracking authorization to restore removed $suffix / $field',
    async ({ suffix, field }) => {
      await f.journeys.block.update({
        where: { id: f.id(suffix) },
        data: { [field]: 'prayerRequest' }
      })
      features.editJourneyTrackingMetrics = false
      const removed = await f.save([
        suffix === 'ac'
          ? { type: 'step_remove', step: { id: f.id('a') } }
          : { type: 'block_remove', block: { id: f.id(suffix) } }
      ])
      const before = await snapshot()
      const history = (
        await f.call('journey_history', { journeyId: f.journeyId })
      ).json.result!.structuredContent!
      expect(history.undoEntryId).toBeNull()
      expect(history.entries).toContainEqual(
        expect.objectContaining({ entryId: removed.historyId, eligible: false })
      )
      denied(await f.historyAction('undo', removed.historyId!))
      expect(await snapshot()).toEqual(before)
      features.editJourneyTrackingMetrics = true
      f.receipt(await f.historyAction('undo', removed.historyId!))
      expect(
        await f.journeys.block.findUnique({ where: { id: f.id(suffix) } })
      ).toMatchObject({ [field]: 'prayerRequest', deletedAt: null })
      features.editJourneyTrackingMetrics = false
      f.receipt(await f.historyAction('redo', removed.historyId!))
    }
  )

  it.each(trackingFields)(
    'copies actual $suffix / $field configuration and gates restoration, not deletion',
    async ({ suffix, field }) => {
      await f.journeys.block.update({
        where: { id: f.id(suffix) },
        data: { [field]: 'prayerRequest' }
      })
      // The fixture's legacy submit Button has no form. Use ordinary navigation
      // state so restoration is eligible independently of the tracking flag.
      await f.journeys.block.update({
        where: { id: f.id('button') },
        data: { submitEnabled: false }
      })
      const source =
        suffix === 'ac'
          ? 'a'
          : suffix === 'video'
            ? 'b'
            : suffix === 'yes'
              ? 'poll'
              : 'button'
      const kind = suffix === 'ac' || suffix === 'video' ? 'step' : 'block'
      const command = {
        type: kind === 'step' ? 'step_duplicate' : 'block_duplicate',
        source: { id: f.id(source) },
        key: 'copy',
        placement: { position: 'end' }
      }
      features.editJourneyTrackingMetrics = false
      const before = await snapshot()
      denied(await f.edit(await f.input([command])))
      expect(await snapshot()).toEqual(before)
      features.editJourneyTrackingMetrics = true
      const copied = await f.save([command])
      const copyId = copied.duplicateMaps!.copy.find(
        ({ sourceId }) => sourceId === f.id(suffix)
      )!.blockId
      expect(
        await f.journeys.block.findUnique({ where: { id: copyId } })
      ).toMatchObject({ [field]: 'prayerRequest', deletedAt: null })
      features.editJourneyTrackingMetrics = false
      f.receipt(await f.historyAction('undo', copied.historyId!))
      const hidden = await snapshot()
      denied(await f.historyAction('redo', copied.historyId!))
      expect(await snapshot()).toEqual(hidden)
      features.editJourneyTrackingMetrics = true
      f.receipt(await f.historyAction('redo', copied.historyId!))
      expect(
        await f.journeys.block.findUnique({ where: { id: copyId } })
      ).toMatchObject({ [field]: 'prayerRequest', deletedAt: null })
    }
  )

  it.each(['presentation', 'structure'])(
    'keeps default %s creation and its history available without tracking',
    async (kind) => {
      features.editJourneyTrackingMetrics = false
      const created = await f.save([
        kind === 'presentation'
          ? {
              type: 'block_add',
              key: 'plain',
              cardId: f.id('ac'),
              placement: { position: 'end' },
              block: { kind: 'button', label: 'Default tracking' }
            }
          : {
              type: 'step_add',
              key: 'plain',
              cardKey: 'plain_card',
              placement: { position: 'end' }
            }
      ])
      f.receipt(await f.historyAction('undo', created.historyId!))
      f.receipt(await f.historyAction('redo', created.historyId!))
    }
  )

  it.each(trackingFields)(
    'gates non-default creation for $suffix / $field without partial writes',
    async ({ suffix, field }) => {
      const key =
        suffix === 'ac'
          ? 'new_card'
          : suffix === 'yes'
            ? 'new_option'
            : 'new_block'
      const content =
        suffix === 'ac'
          ? []
          : [
              {
                key: suffix === 'yes' ? 'new_poll' : key,
                content:
                  suffix === 'yes'
                    ? {
                        kind: 'poll',
                        options: [{ key, label: 'Tracked option' }]
                      }
                    : { kind: suffix === 'video' ? 'video' : 'button' }
              }
            ]
      const input = await f.input([
        {
          type: 'typography_set',
          blockId: f.id('heading'),
          content: 'Atomic with tracking'
        },
        {
          type: 'step_add',
          key: 'new_step',
          cardKey: 'new_card',
          placement: { position: 'end' },
          content
        },
        { type: 'tracking_set', block: { local: key }, [field]: 'share' }
      ])
      features.editJourneyTrackingMetrics = false
      const before = await snapshot()
      denied(await f.edit(input))
      expect(await snapshot()).toEqual(before)
      features.editJourneyTrackingMetrics = true
      const saved = f.receipt(await f.edit(input))
      expect(
        await f.journeys.block.findUnique({ where: { id: saved.idMap[key] } })
      ).toMatchObject({ [field]: 'share' })
      features.editJourneyTrackingMetrics = false
      const committed = await snapshot()
      expect(f.receipt(await f.edit(input))).toEqual(saved)
      expect(await snapshot()).toEqual(committed)
    }
  )

  it.each(['planning', 'commit'])(
    'gates same-batch copy sources at %s authorization and preserves atomic receipts/history',
    async (phase) => {
      await f.journeys.block.update({
        where: { id: f.id('button') },
        data: { eventLabel: 'share', submitEnabled: false }
      })
      const input = await f.input([
        {
          type: 'typography_set',
          blockId: f.id('heading'),
          content: 'Both copies or nothing'
        },
        {
          type: 'block_duplicate',
          source: { id: f.id('button') },
          key: 'first',
          placement: { position: 'end' }
        },
        {
          type: 'block_duplicate',
          source: { local: 'first' },
          key: 'second',
          placement: { position: 'end' }
        }
      ])
      const before = await snapshot()
      if (phase === 'planning') features.editJourneyTrackingMetrics = false
      else
        f.checkpoint = async (point) => {
          if (point === 'after_accept')
            features.editJourneyTrackingMetrics = false
        }
      denied(await f.edit(input))
      expect(await snapshot()).toEqual(before)
      f.checkpoint = undefined
      features.editJourneyTrackingMetrics = true
      const saved = f.receipt(await f.edit(input))
      for (const key of ['first', 'second'])
        expect(
          await f.journeys.block.findUnique({ where: { id: saved.idMap[key] } })
        ).toMatchObject({ eventLabel: 'share', deletedAt: null })
      features.editJourneyTrackingMetrics = false
      const committed = await snapshot()
      expect(f.receipt(await f.edit(input))).toEqual(saved)
      expect(await snapshot()).toEqual(committed)
      await f.journeys.userTeam.delete({
        where: {
          teamId_userId: { teamId: 'structure-team-alice', userId: 'alice' }
        }
      })
      denied(await f.edit(input))
    }
  )

  it('preserves legacy tracking in sparse text, layout and navigation edits and unrelated history', async () => {
    for (const { suffix, field } of trackingFields)
      await f.journeys.block.update({
        where: { id: f.id(suffix) },
        data: { [field]: 'share' }
      })
    features.editJourneyTrackingMetrics = false
    const saved = await f.save([
      {
        type: 'typography_set',
        blockId: f.id('heading'),
        content: 'Sparse text'
      },
      { type: 'button_set', blockId: f.id('button'), label: 'Sparse label' },
      { type: 'card_set', blockId: f.id('ac'), backgroundColor: '#123456' },
      {
        type: 'action_set',
        block: { id: f.id('yes') },
        action: { kind: 'step', destination: { id: f.id('c') } }
      }
    ])
    for (const direction of ['undo', 'redo'] as const) {
      f.receipt(await f.historyAction(direction, saved.historyId!))
      for (const { suffix, field } of trackingFields)
        expect(
          await f.journeys.block.findUnique({ where: { id: f.id(suffix) } })
        ).toMatchObject({ [field]: 'share' })
    }
  })

  it.each(['invalid', 'uninitialized', 'missing', 'nonboolean'] as const)(
    'denies tracking with %s evaluation while preserving authorized reads',
    async (state) => {
      if (state === 'invalid') flagStateValid = false
      if (state === 'uninitialized') providerInitialized = false
      if (state === 'missing')
        flagOverrides.editJourneyTrackingMetrics = undefined
      if (state === 'nonboolean')
        flagOverrides.editJourneyTrackingMetrics = 'true'
      expect(JSON.stringify((await f.discover()).result.tools)).not.toContain(
        'tracking_set'
      )
      const before = await snapshot()
      denied(
        await f.edit(
          await f.input([
            {
              type: 'tracking_set',
              block: { id: f.id('ac') },
              eventLabel: 'share'
            }
          ])
        )
      )
      expect(await snapshot()).toEqual(before)
      expect(
        (
          await f.call('journey_read', {
            journeyId: f.journeyId,
            view: 'settings'
          })
        ).json.result!.isError
      ).not.toBe(true)
    }
  )

  it.each(trackingFields)(
    'sets, replaces and clears $suffix / $field only with current tracking authorization',
    async ({ suffix, field }) => {
      const blockId = f.id(suffix)
      const command = (value: string | null) => ({
        type: 'tracking_set',
        block: { id: blockId },
        [field]: value
      })
      const assertDenied = async (value: string | null) => {
        const before = await snapshot()
        denied(await f.edit(await f.input([command(value)])))
        expect(await snapshot()).toEqual(before)
      }
      features.editJourneyTrackingMetrics = false
      await assertDenied('prayerRequest')
      features.editJourneyTrackingMetrics = true
      const receipt = await f.save([command('prayerRequest')])
      expect(
        await f.journeys.block.findUnique({ where: { id: blockId } })
      ).toMatchObject({ [field]: 'prayerRequest' })
      const admin = await f.adminRead(
        'blocks { id ... on CardBlock { eventLabel } ... on ButtonBlock { eventLabel } ... on RadioOptionBlock { eventLabel } ... on VideoBlock { eventLabel endEventLabel } }'
      )
      expect(admin.errors).toBeUndefined()
      expect(JSON.stringify(admin.data)).toContain('prayerRequest')
      f.receipt(await f.historyAction('undo', receipt.historyId!))
      expect(
        await f.journeys.block.findUnique({ where: { id: blockId } })
      ).toMatchObject({ [field]: null })
      features.editJourneyTrackingMetrics = false
      const undone = await snapshot()
      denied(await f.historyAction('redo', receipt.historyId!))
      expect(await snapshot()).toEqual(undone)
      features.editJourneyTrackingMetrics = true
      f.receipt(await f.historyAction('redo', receipt.historyId!))
      features.editJourneyTrackingMetrics = false
      await assertDenied('share')
      await assertDenied(null)
      const committed = await snapshot()
      denied(await f.historyAction('undo', receipt.historyId!))
      expect(await snapshot()).toEqual(committed)
      features.editJourneyTrackingMetrics = true
      await f.save([command('share')])
      expect(
        await f.journeys.block.findUnique({ where: { id: blockId } })
      ).toMatchObject({ [field]: 'share' })
      await f.save([command(null)])
      expect(
        await f.journeys.block.findUnique({ where: { id: blockId } })
      ).toMatchObject({ [field]: null })
    }
  )

  it.each([false, true])(
    'preserves ordinary Admin tracking writes with template=%s while MCP remains restricted',
    async (template) => {
      features.editJourneyTrackingMetrics = false
      await f.journeys.journey.update({
        where: { id: f.journeyId },
        data: { template }
      })
      const result = await f.adminMutation(
        'mutation($id: ID!) { buttonBlockUpdate(id: $id, input: { eventLabel: share }) { id eventLabel } }',
        { id: f.id('button') }
      )
      expect(result.errors).toBeUndefined()
      expect(
        await f.journeys.block.findUnique({ where: { id: f.id('button') } })
      ).toMatchObject({ eventLabel: 'share' })
      const before = await snapshot()
      denied(
        await f.edit(
          await f.input([
            {
              type: 'tracking_set',
              block: { id: f.id('button') },
              eventLabel: null
            }
          ])
        )
      )
      expect(await snapshot()).toEqual(before)
      if (template) {
        features.editJourneyTrackingMetrics = true
        denied(
          await f.edit(
            await f.input([
              {
                type: 'tracking_set',
                block: { id: f.id('button') },
                eventLabel: null
              }
            ])
          )
        )
        expect(await snapshot()).toEqual(before)
      }
    }
  )

  it('rejects forged template state and template-source references without expanding MCP authority', async () => {
    features.editJourneyTrackingMetrics = false
    const before = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share',
            template: true
          }
        ])
      ),
      'VALIDATION_FAILED'
    )
    const source = await f.journeys.journey.create({
      data: {
        slug: `template-${randomUUID()}`,
        title: 'Synthetic template source',
        languageId: '529',
        template: true,
        status: 'draft',
        teamId: 'structure-team-alice',
        blocks: {
          create: { typename: 'StepBlock', id: `template-step-${randomUUID()}` }
        }
      },
      include: { blocks: true }
    })
    await f.journeys.journey.update({
      where: { id: f.journeyId },
      data: { fromTemplateId: source.id }
    })
    const adopted = await snapshot()
    denied(
      await f.edit(
        await f.input([
          {
            type: 'tracking_set',
            block: { id: f.id('ac') },
            eventLabel: 'share'
          }
        ])
      )
    )
    denied(
      await f.edit(
        await f.input([
          {
            type: 'step_duplicate',
            source: { id: source.blocks[0].id },
            key: 'copy',
            placement: { position: 'end' }
          }
        ])
      )
    )
    expect(await snapshot()).toEqual(adopted)
    expect((await snapshot()).blocks).toEqual(before.blocks)
  })

  it.each(['websiteMode', 'editJourneyTrackingMetrics'] as const)(
    'checks current %s at edit acceptance and in history',
    async (feature) => {
      const command =
        feature === 'websiteMode'
          ? { type: 'journey_appearance_set', website: true }
          : {
              type: 'tracking_set',
              block: { id: f.id('ac') },
              eventLabel: 'share'
            }
      const before = await snapshot()
      f.checkpoint = async (point) => {
        if (point === 'before_accept') features[feature] = false
      }
      denied(await f.edit(await f.input([command])))
      expect(await snapshot()).toEqual(before)
      f.checkpoint = undefined
      features[feature] = true
      const receipt = await f.save([command])
      features[feature] = false
      const committed = await snapshot()
      denied(await f.historyAction('undo', receipt.historyId!))
      expect(await snapshot()).toEqual(committed)
    }
  )

  it.each(cases)(
    'rejects stale, read-only, role-ineligible and published writes without effects: $command',
    async ({ command }) => {
      const before = await snapshot()
      const input = await f.input([command])
      denied(
        await f.edit({ ...input, expectedRevision: '0' }),
        'REVISION_CONFLICT'
      )
      const readOnly = await f.consent('view')
      denied(await f.edit(input, readOnly))
      await f.journeys.userTeam.delete({
        where: {
          teamId_userId: { teamId: (await journey()).teamId, userId: 'alice' }
        }
      })
      denied(await f.edit(input))
      await f.journeys.userTeam.create({
        data: {
          teamId: (await journey()).teamId,
          userId: 'alice',
          role: 'manager'
        }
      })
      expect(await snapshot()).toEqual(before)
      await f.journeys.journey.update({
        where: { id: f.journeyId },
        data: {
          status: 'published',
          publishedAt: new Date(),
          firstPublishedAt: new Date()
        }
      })
      const published = await snapshot()
      expect((await f.edit(await f.input([command]))).text).toMatch(
        /NOT_EDITABLE|ACCESS_DENIED_OR_NOT_FOUND/
      )
      expect(await snapshot()).toEqual(published)
    }
  )

  it('rejects hidden Host, creator, lifecycle and foreign menu fields even for a team manager', async () => {
    const before = await snapshot()
    for (const forbidden of [
      { hostId: null },
      { host: { create: { title: 'Host' } } },
      { creatorDescription: 'Creator' },
      { template: true },
      { status: 'published' },
      { slug: 'public' },
      { menuStepBlockId: 'foreign' },
      { plausibleToken: 'secret' }
    ]) {
      denied(
        await f.edit(
          await f.input([{ type: 'journey_appearance_set', ...forbidden }])
        ),
        'VALIDATION_FAILED'
      )
    }
    expect(await snapshot()).toEqual(before)
  })

  it('enforces the mounted required title and social text bounds without effects', async () => {
    const before = await snapshot()
    for (const command of [
      { type: 'journey_details_set', title: '' },
      { type: 'journey_social_set', seoTitle: 'a'.repeat(50) },
      { type: 'journey_social_set', seoDescription: 'b'.repeat(180) }
    ])
      denied(await f.edit(await f.input([command])), 'VALIDATION_FAILED')
    expect(await snapshot()).toEqual(before)
  })

  it('preserves later title changes on affected-field undo conflict', async () => {
    const receipt = await f.save([
      { type: 'journey_details_set', title: 'Agent title' }
    ])
    await f.journeys.journey.update({
      where: { id: f.journeyId },
      data: { title: 'Human title' }
    })
    const before = await snapshot()
    denied(
      await f.historyAction('undo', receipt.historyId!),
      'HISTORY_CONFLICT'
    )
    expect(await snapshot()).toEqual(before)
  })

  it('scopes website Card slugs to Steps and rejects disabled and unavailable controls', async () => {
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const receipt = await f.save([
      { type: 'card_slug_set', step: { id: f.id('a') }, slug: 'Learn More!' }
    ])
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ slug: 'learn-more' })
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('ac') } })
    ).toMatchObject({ slug: null })
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    for (const command of [
      { type: 'card_slug_set', step: { id: f.id('b') }, slug: 'learn-more' },
      { type: 'card_slug_set', step: { id: f.id('ac') }, slug: 'other' },
      { type: 'journey_appearance_set', showShareButton: true },
      {
        type: 'tracking_set',
        block: { id: f.id('heading') },
        eventLabel: 'share'
      },
      {
        type: 'tracking_set',
        block: { id: f.id('ac') },
        endEventLabel: 'share'
      }
    ]) {
      const before = await snapshot()
      expect(
        (await f.edit(await f.input([command]))).json.result?.isError
      ).toBe(true)
      expect(await snapshot()).toEqual(before)
    }
    features.websiteMode = false
    for (const command of [
      { type: 'card_slug_set', step: { id: f.id('b') }, slug: '' },
      { type: 'journey_appearance_set', menuButtonIcon: null },
      { type: 'menu_create', key: 'menu' },
      { type: 'menu_remove' }
    ])
      denied(await f.edit(await f.input([command])))
    denied(await f.historyAction('undo', receipt.historyId!))
    features.websiteMode = true
    const cleared = await f.save([
      { type: 'card_slug_set', step: { id: f.id('a') }, slug: '' }
    ])
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ slug: null })
    f.receipt(await f.historyAction('undo', cleared.historyId!))
  })

  it('supports sparse font commands in one batch and rejects duplicate fields without effects', async () => {
    await f.save([
      { type: 'journey_fonts_set', headerFont: 'Inter' },
      { type: 'journey_fonts_set', bodyFont: 'Nunito' }
    ])
    expect(await theme()).toMatchObject({
      headerFont: 'Inter',
      bodyFont: 'Nunito'
    })
    for (const commands of [
      [
        { type: 'journey_fonts_set', headerFont: 'Inter' },
        { type: 'journey_fonts_set', headerFont: 'Oswald' }
      ],
      [
        { type: 'journey_details_set', title: 'A' },
        { type: 'journey_details_set', title: 'B' }
      ],
      [
        { type: 'chat_button_add', key: 'chat', platform: null, link: '' },
        { type: 'chat_button_add', key: 'chat', platform: null, link: '' }
      ]
    ]) {
      const before = await snapshot()
      denied(await f.edit(await f.input(commands)), 'VALIDATION_FAILED')
      expect(await snapshot()).toEqual(before)
    }
    const before = await f.counts()
    const noop = await f.save([
      { type: 'journey_fonts_set', headerFont: 'Inter' }
    ])
    expect(noop.historyId).toBeNull()
    expect(await f.counts()).toMatchObject({
      history: before.history,
      effects: before.effects
    })
  })

  it('replays website mode and a Step slug together through full undo and redo', async () => {
    await f.journeys.block.update({
      where: { id: f.id('a') },
      data: { slug: 'prior-slug' }
    })
    const receipt = await f.save([
      { type: 'journey_appearance_set', website: true },
      { type: 'card_slug_set', step: { id: f.id('a') }, slug: 'Learn More' }
    ])
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await journey()).toMatchObject({ website: false })
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ slug: 'prior-slug' })
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect(await journey()).toMatchObject({ website: true })
    expect(
      await f.journeys.block.findUnique({ where: { id: f.id('a') } })
    ).toMatchObject({ slug: 'learn-more' })
  })

  it('restores reaction settings together with their recorded website-mode transition', async () => {
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const receipt = await f.save([
      { type: 'journey_appearance_set', website: false, showShareButton: true }
    ])
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await journey()).toMatchObject({
      website: true,
      showShareButton: false
    })
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect(await journey()).toMatchObject({
      website: false,
      showShareButton: true
    })
  })

  it('rechecks menu eligibility when generic Step removal clears the owning reference', async () => {
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const created = await f.save([{ type: 'menu_create', key: 'menu' }])
    const command = { type: 'step_remove', step: { id: created.idMap.menu } }
    features.websiteMode = false
    let before = await snapshot()
    denied(await f.edit(await f.input([command])))
    expect(await snapshot()).toEqual(before)
    features.websiteMode = true
    await f.save([{ type: 'journey_appearance_set', website: false }])
    before = await snapshot()
    denied(await f.edit(await f.input([command])), 'VALIDATION_FAILED')
    expect(await snapshot()).toEqual(before)
    await f.save([{ type: 'journey_appearance_set', website: true }])
    const removed = await f.save([command])
    expect((await journey()).menuStepBlockId).toBeNull()
    f.receipt(await f.historyAction('undo', removed.historyId!))
    expect((await journey()).menuStepBlockId).toBe(created.idMap.menu)
  })

  it('preserves later chat and font changes instead of removing newly created rows during undo', async () => {
    const created = await f.save([
      { type: 'chat_button_add', key: 'chat', platform: 'custom', link: '' },
      { type: 'journey_fonts_set', headerFont: 'Inter' }
    ])
    await f.journeys.chatButton.update({
      where: { id: created.idMap.chat },
      data: { platform: 'signal' }
    })
    const before = await snapshot()
    denied(
      await f.historyAction('undo', created.historyId!),
      'HISTORY_CONFLICT'
    )
    expect(await snapshot()).toEqual(before)
    await f.journeys.chatButton.update({
      where: { id: created.idMap.chat },
      data: { platform: 'custom' }
    })
    await f.journeys.journeyTheme.update({
      where: { journeyId: f.journeyId },
      data: { bodyFont: 'Nunito' }
    })
    denied(
      await f.historyAction('undo', created.historyId!),
      'HISTORY_CONFLICT'
    )
    expect(await theme()).toMatchObject({
      headerFont: 'Inter',
      bodyFont: 'Nunito'
    })
  })

  it('keeps existing chat IDs independent of font ownership in a mixed batch', async () => {
    await f.journeys.chatButton.create({
      data: {
        id: 'theme',
        journeyId: f.journeyId,
        platform: 'custom',
        link: 'https://example.test/chat'
      }
    })
    const receipt = await f.save([
      { type: 'journey_fonts_set', headerFont: 'Inter' },
      { type: 'chat_button_remove', chatButtonId: 'theme' }
    ])
    expect(await theme()).toMatchObject({ headerFont: 'Inter' })
    expect(await chats()).toEqual([])
    f.receipt(await f.historyAction('undo', receipt.historyId!))
    expect(await theme()).toBeNull()
    expect(await chats()).toMatchObject([
      { id: 'theme', link: 'https://example.test/chat' }
    ])
    f.receipt(await f.historyAction('redo', receipt.historyId!))
    expect(await theme()).toMatchObject({ headerFont: 'Inter' })
    expect(await chats()).toEqual([])
  })

  it('restores a removed chat only within the current limit and rejects affected-link history conflicts', async () => {
    const created = await f.save([
      { type: 'chat_button_add', key: 'one', platform: 'custom', link: '' },
      { type: 'chat_button_add', key: 'two', platform: 'custom', link: '' }
    ])
    const removed = await f.save([
      { type: 'chat_button_remove', chatButtonId: created.idMap.one }
    ])
    await f.journeys.chatButton.create({
      data: { journeyId: f.journeyId, platform: 'telegram' }
    })
    const before = await snapshot()
    denied(
      await f.historyAction('undo', removed.historyId!),
      'HISTORY_CONFLICT'
    )
    expect(await snapshot()).toEqual(before)
    const changed = await f.save([
      {
        type: 'chat_button_set',
        chatButtonId: created.idMap.two,
        platform: null,
        link: 'tel:+15555550100'
      }
    ])
    await f.journeys.chatButton.update({
      where: { id: created.idMap.two },
      data: { link: 'https://human.example.test' }
    })
    denied(
      await f.historyAction('undo', changed.historyId!),
      'HISTORY_CONFLICT'
    )
  })

  it('rejects a revoked edit grant for every new command family without data effects', async () => {
    await f.auth.agentConnection.updateMany({
      where: { userId: 'alice' },
      data: { revokedAt: new Date() }
    })
    const before = await snapshot()
    for (const command of [
      { type: 'journey_fonts_set', headerFont: 'Inter' },
      { type: 'journey_social_set', seoTitle: 'Social' },
      { type: 'journey_details_set', title: 'Title' },
      { type: 'journey_appearance_set', website: true },
      { type: 'menu_create', key: 'menu' },
      { type: 'menu_remove' },
      { type: 'chat_button_add', key: 'chat', platform: 'custom', link: '' },
      { type: 'chat_button_set', chatButtonId: 'foreign', link: '' },
      { type: 'chat_button_remove', chatButtonId: 'foreign' },
      { type: 'tracking_set', block: { id: f.id('ac') }, eventLabel: null }
    ])
      expect(
        (await f.edit(await f.input([command]))).json.result?.isError
      ).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it('recovers a lost font/chat response through exact replay and rejects a reused key', async () => {
    const input = await f.input(
      [
        { type: 'journey_fonts_set', headerFont: 'Inter' },
        {
          type: 'chat_button_add',
          key: 'chat',
          platform: 'custom',
          link: 'hello@example.test'
        }
      ],
      randomUUID()
    )
    f.loseNextResponse()
    expect((await f.edit(input)).json.result?.isError).toBe(true)
    const receipt = f.receipt(await f.edit(input))
    expect(await chats()).toHaveLength(1)
    expect(await theme()).not.toBeNull()
    expect(f.receipt(await f.edit(input))).toEqual(receipt)
    denied(
      await f.edit({
        ...input,
        commands: [{ type: 'journey_fonts_set', headerFont: 'Oswald' }]
      }),
      'IDEMPOTENCY_KEY_REUSED'
    )
  })
})
