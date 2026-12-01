import { z } from 'zod'

import {
  configuredMedia,
  unavailableMedia
} from '@core/yoga/mcp/mediaAvailability'
import { mediaStartInput } from '@core/yoga/mcp/mediaJobContract'

import { projectMediaTools, readMediaAvailability } from './mediaCapabilities'

const command = (type: string) => ({ properties: { type: { const: type } } })
const tools = [
  {
    name: 'journey_edit',
    inputSchema: {
      anyOf: [
        command('typography_set'),
        command('image_set'),
        command('card_starter_apply')
      ]
    }
  },
  { name: 'journey_media_search', inputSchema: {} },
  { name: 'journey_media_start', inputSchema: {} },
  { name: 'journey_media_status', inputSchema: {} },
  { name: 'journey_read', inputSchema: {} }
]

describe('media discovery', () => {
  it('filters unavailable alternatives in the actual job input schema', () => {
    const media = configuredMedia({
      MCP_MEDIA_ENABLED: 'true',
      MCP_IMAGE_UPLOADS_ENABLED: 'true'
    })
    const projected = projectMediaTools(
      [
        {
          name: 'journey_media_start',
          inputSchema: z.toJSONSchema(mediaStartInput)
        }
      ],
      media
    )
    const wireSchema = JSON.stringify(projected[0].inputSchema)
    expect(wireSchema).toContain('image_upload')
    expect(wireSchema).not.toContain('video_upload')
    expect(wireSchema).not.toContain('image_generation')
  })

  it('keeps content tools and commands when the participant is disabled or unreachable', () => {
    for (const state of ['disabled', 'unavailable'] as const) {
      const projected = projectMediaTools(tools, unavailableMedia(state))
      expect(projected.map((tool) => tool.name)).toEqual([
        'journey_edit',
        'journey_read'
      ])
      expect(projected[0].inputSchema).toEqual({
        anyOf: [command('typography_set')]
      })
    }
  })

  it('advertises source selection independently of allocation and treats old owners conservatively', () => {
    expect(
      projectMediaTools(
        tools,
        configuredMedia({ MCP_MEDIA_ENABLED: 'true' })
      ).map((tool) => tool.name)
    ).toEqual(['journey_edit', 'journey_media_search', 'journey_read'])
    expect(readMediaAvailability(undefined).state).toBe('unavailable')
    expect(tools[0].inputSchema.anyOf).toHaveLength(3)
  })
})
