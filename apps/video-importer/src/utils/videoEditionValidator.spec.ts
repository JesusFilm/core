import assert from 'node:assert/strict'
import { afterEach, describe, it, mock } from 'node:test'

function getModuleExports<T>(module: T): any {
  return (module as any)['module.exports'] ?? (module as any).default ?? module
}

class FakeGraphQLClientError extends Error {
  constructor(
    message: string,
    readonly response: { status: number; errors?: Array<{ message: string }> }
  ) {
    super(message)
  }
}

class FakeGraphQLTransportError extends Error {
  constructor(
    message: string,
    readonly endpoint: string,
    cause: unknown
  ) {
    super(message, { cause })
  }

  get causeCode(): string | undefined {
    return (this.cause as { code?: string }).code
  }
}

let currentRequest: () => Promise<unknown> = async () => ({})

function mockClientRequest(request: () => Promise<unknown>): void {
  currentRequest = request
}

mock.module('../gql/graphqlClient', {
  namedExports: {
    GraphQLClientError: FakeGraphQLClientError,
    GraphQLTransportError: FakeGraphQLTransportError,
    getGraphQLClient: async () => ({ request: () => currentRequest() })
  }
})

describe('videoEditionValidator', () => {
  afterEach(() => {
    mock.reset()
  })

  it('should reject when validateLanguage cannot find the language', async () => {
    process.env.SKIP_ENV_VALIDATION = '1'

    const requestMock = mock.fn(async () => ({ language: null }))

    mockClientRequest(requestMock)

    const validatorModule = await import('./videoEditionValidator')
    const { validateLanguage } = getModuleExports(validatorModule)

    await assert.rejects(
      () => validateLanguage('999'),
      new Error('Language with ID "999" does not exist in the database')
    )

    assert.equal(requestMock.mock.calls.length, 1)
  })

  it('reports server-rejected validation queries', async () => {
    process.env.SKIP_ENV_VALIDATION = '1'
    mockClientRequest(async () => {
      throw new FakeGraphQLClientError('Not authorized', {
        status: 200,
        errors: [{ message: 'Not authorized' }]
      })
    })

    const { validateLanguage } = getModuleExports(
      await import('./videoEditionValidator')
    )

    await assert.rejects(
      () => validateLanguage('529'),
      /Validation query rejected by server: Not authorized/
    )
  })

  it('reports unreachable endpoints from transport errors', async () => {
    process.env.SKIP_ENV_VALIDATION = '1'
    mockClientRequest(async () => {
      throw new FakeGraphQLTransportError(
        'failed',
        'https://api.example.com/graphql',
        Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
      )
    })

    const { validateLanguage } = getModuleExports(
      await import('./videoEditionValidator')
    )

    await assert.rejects(
      () => validateLanguage('529'),
      /Cannot reach GraphQL endpoint https:\/\/api\.example\.com\/graphql \(ECONNREFUSED\)/
    )
  })
})
