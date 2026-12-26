import { z } from 'zod'

import { editInput } from '@core/yoga/mcp/editContract'
import {
  fingerprint,
  maxStructuredResultBytes
} from '@core/yoga/mcp/readContract'

import {
  projectCapabilities,
  projectCommandSchema
} from './authoringCapabilities'

describe('MCP capability projection', () => {
  it('projects each list row like an individual read without changing the owner payload', () => {
    const editable = {
      id: 'first',
      commands: [
        'typography_set',
        'tracking_set',
        'card_chat_set',
        'menu_create',
        'menu_remove',
        'card_slug_set'
      ],
      allowedOperations: ['journey_read', 'journey_edit']
    }
    const rows = [
      editable,
      { ...editable, id: 'second' },
      { id: 'view-only', commands: [], allowedOperations: ['journey_read'] }
    ]
    const owner = {
      contractVersion: '1' as const,
      journeys: rows,
      nextCursor: 'next'
    }
    const original = structuredClone(owner)
    const hash = fingerprint(owner)
    for (const features of [
      [],
      ['aiChatEditor', 'websiteMode', 'editJourneyTrackingMetrics'] as const
    ]) {
      const projected = projectCapabilities(owner, [...features])
      expect(projected.journeys).toEqual(
        rows.map((row) => ({
          ...row,
          commands: projectCapabilities({ contractVersion: '1', ...row }, [
            ...features
          ]).commands
        }))
      )
      expect(projected.nextCursor).toBe('next')
    }
    expect(owner).toEqual(original)
    expect(fingerprint(owner)).toBe(hash)
  })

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

  it.each(['undo', 'redo'] as const)(
    'filters library %s restores with the gate off while preserving clear and exempt actions and the owner hash',
    (direction) => {
      for (const provenance of ['library', 'upload', 'generated', 'clear']) {
        const owner = {
          contractVersion: '1' as const,
          kind: 'journey_history',
          undoEntryId: direction === 'undo' ? 'entry' : null,
          redoEntryId: direction === 'redo' ? 'entry' : null,
          entries: [
            {
              entryId: 'entry',
              eligible: true,
              requiredFeatures: provenance === 'library' ? ['mediaLibrary'] : []
            }
          ]
        }
        const original = structuredClone(owner)
        const hash = fingerprint(owner)
        for (const allowed of [false, true]) {
          const projected = projectCapabilities(
            owner,
            allowed ? ['mediaLibrary'] : []
          )
          const eligible = allowed || provenance !== 'library'
          expect(projected.entries).toMatchObject([
            { entryId: 'entry', eligible }
          ])
          expect(
            projected[direction === 'undo' ? 'undoEntryId' : 'redoEntryId']
          ).toBe(eligible ? 'entry' : null)
          expect(owner).toEqual(original)
          expect(fingerprint(owner)).toBe(hash)
        }
      }
    }
  )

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

  it('preserves every row and pagination of a full list when capability metadata does not fit', () => {
    const owner = {
      contractVersion: '1' as const,
      journeys: [
        { id: 'first', commands: ['typography_set'] },
        { id: 'second', commands: [] }
      ],
      nextCursor: 'next',
      content: ''
    }
    owner.content = 'x'.repeat(
      maxStructuredResultBytes - Buffer.byteLength(JSON.stringify(owner))
    )
    const projected = projectCapabilities(owner, ['websiteMode'])
    expect(projected).toEqual(owner)
    expect(Buffer.byteLength(JSON.stringify(projected))).toBe(
      maxStructuredResultBytes
    )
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
