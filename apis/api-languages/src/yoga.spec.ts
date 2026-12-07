import { prismaMock } from '../test/prismaMock'

import { yoga } from './yoga'

describe('yoga health endpoints', () => {
  // The ALB target group health-checks /health. It must not depend on the
  // Prisma pool: a full pool would fail the check and get the task replaced.
  describe('/health', () => {
    it('responds 200 without querying the database', async () => {
      prismaMock.$queryRaw.mockRejectedValue(new Error('pool exhausted'))

      const response = await yoga.fetch('http://localhost/health')

      expect(response.status).toBe(200)
      expect(prismaMock.$queryRaw).not.toHaveBeenCalled()
    })
  })

  describe('/.well-known/apollo/server-health', () => {
    it('responds 200 when the database answers', async () => {
      prismaMock.$queryRaw.mockResolvedValue([{ '?column?': 1 }])

      const response = await yoga.fetch(
        'http://localhost/.well-known/apollo/server-health'
      )

      expect(response.status).toBe(200)
      expect(prismaMock.$queryRaw).toHaveBeenCalled()
    })

    it('responds 503 when the database query fails', async () => {
      prismaMock.$queryRaw.mockRejectedValue(new Error('pool exhausted'))

      const response = await yoga.fetch(
        'http://localhost/.well-known/apollo/server-health'
      )

      expect(response.status).toBe(503)
    })
  })
})
