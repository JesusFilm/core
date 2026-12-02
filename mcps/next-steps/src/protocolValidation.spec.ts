import { InMemoryTransport } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { maxToolInputBytes } from '@core/yoga/mcp/readContract'

import { createProtocolServer } from './protocol'
import type { ReadSession } from './reads'

async function withProtocol(
  read: ReadSession['read'],
  inspect: (
    call: (name: string, input: Record<string, unknown>) => Promise<unknown>
  ) => Promise<void>
) {
  const server = createProtocolServer({
    read,
    authorizeOutput: vi.fn(),
    settleOutput: vi.fn(async () => undefined)
  })
  const [client, owner] = InMemoryTransport.createLinkedPair()
  let id = 0
  let receive: ((message: unknown) => void) | undefined
  client.onmessage = (message) => {
    if ('id' in message && message.id === id) receive?.(message)
  }
  async function request(method: string, params: Record<string, unknown>) {
    const response = new Promise<unknown>((resolve) => {
      receive = resolve
    })
    await client.send({ jsonrpc: '2.0', id: ++id, method, params })
    return response
  }
  await server.connect(owner)
  await client.start()
  try {
    await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'controlled-validation', version: '1' }
    })
    await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    await inspect((name, input) =>
      request('tools/call', { name, arguments: input })
    )
  } finally {
    await client.close()
    await server.close()
  }
}

const toolFailure = z.object({
  result: z.object({
    isError: z.literal(true),
    structuredContent: z.object({
      contractVersion: z.literal('1'),
      code: z.string()
    })
  })
})

describe('protocol input validation and denial projection', () => {
  it.each([
    { limit: 0 },
    { query: 'private-input-sentinel', unexpected: true }
  ])(
    'rejects invalid list arguments before invoking the reader: %j',
    async (input) => {
      const read = vi.fn<ReadSession['read']>()
      await withProtocol(read, async (call) => {
        const response = await call('journeys_list', input)
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          'VALIDATION_FAILED'
        )
        expect(read).not.toHaveBeenCalled()
        expect(JSON.stringify(response)).not.toContain('private-input-sentinel')
      })
    }
  )

  it('rejects oversized valid edit input before invoking the reader without echoing content', async () => {
    const read = vi.fn<ReadSession['read']>()
    await withProtocol(read, async (call) => {
      const response = await call('journey_edit', {
        journeyId: 'controlled-journey',
        expectedRevision: '1',
        idempotencyKey: 'controlled-operation-key',
        commands: [
          {
            type: 'typography_set',
            blockId: 'controlled-block',
            content: 'private-input-sentinel'.padEnd(maxToolInputBytes, 'x')
          }
        ]
      })
      expect(toolFailure.parse(response).result.structuredContent.code).toBe(
        'LIMIT_EXCEEDED'
      )
      expect(read).not.toHaveBeenCalled()
      expect(JSON.stringify(response)).not.toContain('private-input-sentinel')
    })
  })

  it.each([
    ['ACCESS_DENIED_OR_NOT_FOUND', 'ACCESS_DENIED_OR_NOT_FOUND'],
    ['RESULT_EXPIRED', 'ACCESS_DENIED_OR_NOT_FOUND'],
    ['private-backend-sentinel', 'DEPENDENCY_UNAVAILABLE']
  ])(
    'maps reader failure %s to the safe code %s',
    async (failure, expected) => {
      const read = vi
        .fn<ReadSession['read']>()
        .mockRejectedValue(new Error(failure))
      await withProtocol(read, async (call) => {
        const response = await call('journeys_list', {})
        expect(toolFailure.parse(response).result.structuredContent.code).toBe(
          expected
        )
        expect(read).toHaveBeenCalledOnce()
        expect(JSON.stringify(response)).not.toContain(
          'private-backend-sentinel'
        )
        if (failure === 'RESULT_EXPIRED')
          expect(JSON.stringify(response)).not.toContain(failure)
      })
    }
  )
})
