import { z } from 'zod'

import { editInput } from '@core/yoga/mcp/editContract'
import { fingerprint } from '@core/yoga/mcp/readContract'

import {
  projectCapabilities,
  projectCommandSchema
} from './authoringCapabilities'

describe('MCP capability projection', () => {
  it('filters command alternatives and website fields while retaining unrestricted commands', () => {
    const schema = z.toJSONSchema(editInput, { io: 'input' })
    const restricted = JSON.stringify(projectCommandSchema(schema, []))
    for (const command of [
      'card_chat_set',
      'tracking_set',
      'menu_create',
      'menu_remove',
      'card_slug_set'
    ])
      expect(restricted).not.toContain(`"const":"${command}"`)
    expect(restricted).toContain('typography_set')
    expect(restricted).toContain('journey_appearance_set')
    expect(restricted).not.toContain('"website":')
    expect(restricted).not.toContain('"menuButtonIcon":')
    expect(
      JSON.stringify(
        projectCommandSchema(schema, [
          'aiChatEditor',
          'websiteMode',
          'editJourneyTrackingMetrics'
        ])
      )
    ).toContain('card_chat_set')
    expect(JSON.stringify(schema)).toContain('card_chat_set')
  })

  it('leaves original owner data intact for fingerprint verification and intersects existing capabilities', () => {
    const owner = {
      contractVersion: '1' as const,
      allowedOperations: ['journey_read', 'journey_edit'],
      commands: ['typography_set', 'tracking_set', 'card_chat_set'],
      content: 'authorized content'
    }
    const hash = fingerprint(owner)
    const denied = projectCapabilities(owner, [])
    expect(denied.commands).toEqual(['typography_set'])
    expect(denied.allowedOperations).toEqual(owner.allowedOperations)
    expect(denied.content).toBe(owner.content)
    expect(fingerprint(owner)).toBe(hash)
    expect(
      projectCapabilities({ ...owner, commands: [] }, ['aiChatEditor']).commands
    ).toEqual([])
  })

  it('filters only currently eligible history actions and denies missing owner requirement metadata', () => {
    const owner = {
      contractVersion: '1' as const,
      kind: 'journey_history',
      undoEntryId: 'chat',
      redoEntryId: 'plain',
      entries: [
        { entryId: 'chat', eligible: true, requiredFeatures: ['aiChatEditor'] },
        { entryId: 'plain', eligible: true, requiredFeatures: [] }
      ]
    }
    expect(projectCapabilities(owner, [])).toMatchObject({
      undoEntryId: null,
      redoEntryId: 'plain',
      entries: [
        { entryId: 'chat', eligible: false },
        { entryId: 'plain', eligible: true }
      ]
    })
    expect(projectCapabilities(owner, ['aiChatEditor']).undoEntryId).toBe(
      'chat'
    )
    expect(
      projectCapabilities({ ...owner, entries: [{ entryId: 'chat' }] }, [
        'aiChatEditor'
      ]).undoEntryId
    ).toBeNull()
  })

  it('preserves a full owner page when optional capability metadata would exceed the response bound', () => {
    const owner = { contractVersion: '1' as const, commands: [], content: '' }
    owner.content = 'x'.repeat(
      524288 - Buffer.byteLength(JSON.stringify(owner))
    )
    const projected = projectCapabilities(owner, ['aiChatEditor'])
    expect(projected.content).toBe(owner.content)
    expect(projected.commands).toEqual([])
    expect(Buffer.byteLength(JSON.stringify(projected))).toBe(524288)
  })

  it('reports tracking history eligibility consistently with the available action', () => {
    const owner = {
      contractVersion: '1' as const,
      kind: 'journey_history',
      undoEntryId: 'tracking',
      redoEntryId: null,
      entries: [
        {
          entryId: 'tracking',
          eligible: true,
          requiredFeatures: ['editJourneyTrackingMetrics']
        }
      ]
    }
    expect(projectCapabilities(owner, [])).toMatchObject({
      undoEntryId: null,
      entries: [{ eligible: false }]
    })
    expect(
      projectCapabilities(owner, ['editJourneyTrackingMetrics'])
    ).toMatchObject({
      undoEntryId: 'tracking',
      entries: [{ eligible: true }]
    })
    expect(owner.entries[0].eligible).toBe(true)
  })

  it('does not advertise tracking editing beyond the owner command capabilities', () => {
    expect(
      projectCapabilities(
        {
          contractVersion: '1',
          commands: [],
          allowedOperations: ['journey_read']
        },
        ['editJourneyTrackingMetrics']
      )
    ).toMatchObject({ commands: [], availableFeatures: [] })
  })
})
