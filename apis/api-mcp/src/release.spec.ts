import { readFileSync } from 'node:fs'

import { type Release, rollbackPlan, validateRelease } from './release'

const example = (): Release =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../tools/scripts/mcp-operations.stage.example.json',
        import.meta.url
      ),
      'utf8'
    )
  ) as Release

describe('stage release declarations and previous-digest rollback', () => {
  it('accepts a pinned stage declaration and returns only an unexecuted rollback plan with gates closed', () => {
    const previous = example()
    const current = example()
    current.sourceCommit = '3'.repeat(40)
    current.components.mcp.digest = `sha256:${'4'.repeat(64)}`
    expect(validateRelease(current)).toEqual(current)
    const plan = rollbackPlan(current, previous)
    expect(plan).toMatchObject({
      qualification: 'unexecuted',
      keepAdmissionClosed: true,
      keepEffectsClosed: true,
      sourceCommit: previous.sourceCommit
    })
    expect(
      plan.images.find((image) => image.participant === 'mcp')?.digest
    ).toBe(`sha256:${'2'.repeat(64)}`)
    expect(JSON.stringify(plan)).not.toContain('parameterArn')
  })

  it.each([
    (r: Release) => {
      r.components.media.digest = 'latest'
    },
    (r: Release) => {
      r.components.users.revision = 'main'
    },
    (r: Release) => {
      r.bounds.replicas = 1
    },
    (r: Release) => {
      r.bounds.requestMs = 20001
    },
    (r: Release) => {
      r.bounds.drainMs = 30001
    },
    (r: Release) => {
      r.bounds.stopSeconds = 10
    },
    (r: Release) => {
      r.bounds.deregistrationSeconds = 19
    },
    (r: Release) => {
      r.issuer = 'http://auth.stage.example.invalid'
    },
    (r: Release) => {
      r.issuer = 'https://user:secret@auth.stage.example.invalid'
    },
    (r: Release) => {
      r.issuer = r.mcpOrigin
    },
    (r: Release) => {
      r.production.origins = [r.adminOrigin]
    },
    (r: Release) => {
      r.firebaseProject = r.production.firebaseProject
    },
    (r: Release) => {
      r.roles.users = r.roles.mcp
    },
    (r: Release) => {
      r.roles.users = 'arn:aws:iam::123456789012:role/production'
    },
    (r: Release) => {
      r.secrets[0].parameterArn =
        'arn:aws:ssm:us-east-2:000000000000:parameter/prod/mcp/exchange'
    },
    (r: Release) => {
      r.secrets.push({ ...r.secrets[0] })
    },
    (r: Release) => {
      r.secrets[0].variable = 'PG_DATABASE_URL_USERS_AUTH'
    },
    (r: Release) => {
      r.secrets[0].variable = 'MUX_TOKEN_SECRET'
    },
    (r: Release) => {
      r.secrets[0].variable = 'AUTH_JWKS'
    },
    (r: Release) => {
      r.secrets[1].participant = 'gateway'
    },
    (r: Release) => {
      r.secrets = []
    },
    (r: Release) => {
      r.secrets = r.secrets.slice(0, 1)
    },
    (r: Release) => {
      r.readableDatabaseRevisions.usersAuthorization = ['3'.repeat(40)]
    }
  ])('rejects unsafe configuration case %#', (change) => {
    const manifest = example()
    change(manifest)
    expect(() => validateRelease(manifest)).toThrow()
  })

  it('rejects obsolete or mixed standalone topology and missing authorization migration evidence', () => {
    const manifest = example()
    expect(() => validateRelease({ ...manifest, schemaVersion: 1 })).toThrow(
      'schemaVersion 2'
    )
    for (const invalid of [
      {
        ...manifest,
        components: { ...manifest.components, auth: manifest.components.users }
      },
      { ...manifest, roles: { ...manifest.roles, auth: manifest.roles.users } },
      {
        ...manifest,
        databaseRevisions: {
          ...manifest.databaseRevisions,
          auth: manifest.databaseRevisions.users
        }
      },
      { ...manifest, authority: { ...manifest.authority, host: 'api-auth' } },
      {
        ...manifest,
        authority: { ...manifest.authority, privateOrigin: manifest.issuer }
      },
      {
        ...manifest,
        retention: { ...manifest.retention, auditOwner: 'api-auth' }
      },
      {
        ...manifest,
        databaseRevisions: {
          users: manifest.databaseRevisions.users,
          journeys: manifest.databaseRevisions.journeys,
          media: manifest.databaseRevisions.media
        }
      },
      {
        ...manifest,
        databaseRoles: {
          ...manifest.databaseRoles,
          usersAuthorization: manifest.databaseRoles.usersAuthorizationMigration
        }
      },
      {
        ...manifest,
        secrets: [
          ...manifest.secrets,
          {
            participant: 'auth',
            variable: 'AUTH_JWKS',
            parameterArn:
              'arn:aws:ssm:us-east-2:000000000000:parameter/stage/auth/keys'
          }
        ]
      },
      {
        ...manifest,
        secrets: [
          ...manifest.secrets,
          {
            participant: 'mcp',
            variable: 'AUTH_COOKIE_KEYS',
            parameterArn:
              'arn:aws:ssm:us-east-2:000000000000:parameter/stage/users/cookies'
          }
        ]
      },
      {
        ...manifest,
        secrets: [
          ...manifest.secrets,
          {
            participant: 'users',
            variable: 'PG_DATABASE_URL_AUTH',
            parameterArn:
              'arn:aws:ssm:us-east-2:000000000000:parameter/stage/users/legacy'
          }
        ]
      }
    ])
      expect(() => validateRelease(invalid)).toThrow()
  })

  it('keeps per-image revision pins and checks both Users migration streams on rollback', () => {
    const current = example()
    const previous = example()
    current.components.users.revision = '9'.repeat(40)
    expect(validateRelease(current).components.users.revision).toBe(
      '9'.repeat(40)
    )
    current.components.users.revision = 'main'
    expect(() => validateRelease(current)).toThrow()
    current.components.users.revision = current.sourceCommit
    current.databaseRevisions.usersAuthorization = '7'.repeat(40)
    current.readableDatabaseRevisions.usersAuthorization.push('7'.repeat(40))
    expect(() => rollbackPlan(current, previous)).toThrow(
      'Previous version cannot read'
    )
    previous.readableDatabaseRevisions.usersAuthorization.push('7'.repeat(40))
    const plan = rollbackPlan(current, previous)
    expect(plan.images.map((image) => image.participant)).toEqual([
      'mcp',
      'gateway',
      'journeys',
      'media',
      'users'
    ])
    expect(plan.databaseRevisions.usersAuthorization).toBe('7'.repeat(40))
    previous.authority.privateOrigin =
      'https://other.stage.internal.example.invalid'
    expect(() => rollbackPlan(current, previous)).toThrow(
      'Rollback authority topology mismatch'
    )
  })

  it('rejects unknown settings, retired upload storage, extended retention and disabled rollout protections', () => {
    const manifest = example()
    for (const invalid of [
      ...['MCP_MEDIA_STAGING_BUCKET', 'MCP_MEDIA_UPLOAD_TICKET_SECRET'].map(
        (variable) => ({
          ...manifest,
          secrets: [
            ...manifest.secrets,
            {
              participant: 'media',
              variable,
              parameterArn:
                'arn:aws:ssm:us-east-2:000000000000:parameter/stage/media/retired'
            }
          ]
        })
      ),
      { ...manifest, token: 'credential-sentinel' },
      { ...manifest, environment: 'production' },
      {
        ...manifest,
        storage: { bucket: 'retired-stage-upload-bucket' }
      },
      {
        ...manifest,
        uploadTransport: 'staged'
      },
      {
        ...manifest,
        retention: { ...manifest.retention, securityAuditDays: 91 }
      },
      {
        ...manifest,
        retention: {
          ...manifest.retention,
          copies: [{ name: 'backup', days: 365 }]
        }
      },
      {
        ...manifest,
        protections: { ...manifest.protections, privateReaders: 0 }
      }
    ])
      expect(() => validateRelease(invalid)).toThrow()
  })

  it('rejects cross-environment, staged-upload and database-incompatible rollback without changing migrations', () => {
    const current = example()
    const previous = example()
    previous.issuer = 'https://old.stage.example.invalid'
    expect(() => rollbackPlan(current, previous)).toThrow(
      'Rollback environment mismatch'
    )
    previous.issuer = current.issuer
    expect(() =>
      rollbackPlan(current, { ...previous, uploadTransport: 'staged' })
    ).toThrow()
    current.databaseRevisions.journeys = '5'.repeat(40)
    current.readableDatabaseRevisions.journeys.push(
      current.databaseRevisions.journeys
    )
    expect(() => rollbackPlan(current, previous)).toThrow(
      'Previous version cannot read'
    )
    previous.readableDatabaseRevisions.journeys.push(
      current.databaseRevisions.journeys
    )
    expect(rollbackPlan(current, previous).databaseRevisions).toEqual(
      current.databaseRevisions
    )
  })
})
