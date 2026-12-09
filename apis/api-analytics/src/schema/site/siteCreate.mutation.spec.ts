import { vi } from 'vitest'

import { Prisma, sites, team_memberships } from '@core/prisma/analytics/client'
import { graphql } from '@core/shared/gql'

import { getAuthenticatedClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'
import { fixedDate } from '../../../test/timers'

vi.mock('short-unique-id', () => ({
  __esModule: true,
  default: vi.fn(function () {
    return { rnd: () => 'test-slug' }
  })
}))

const SITE_CREATE_MUTATION = graphql(`
  mutation SiteCreate($input: SiteCreateInput!) {
    siteCreate(input: $input) {
      ... on Error {
        message
        __typename
      }
      ... on MutationSiteCreateSuccess {
        data {
          id
          domain
          __typename
          memberships {
            id
            role
            __typename
          }
          goals {
            id
            eventName
            __typename
          }
          sharedLinks {
            id
            slug
            __typename
          }
        }
      }
    }
  }
`)

describe('siteCreateMutation', () => {
  const client = getAuthenticatedClient()
  const date = fixedDate()

  beforeEach(() => {
    // The caller owns team 3, and is its only member.
    prismaMock.team_memberships.findFirst.mockResolvedValue({
      team_id: BigInt(3)
    } as unknown as team_memberships)
    prismaMock.team_memberships.findMany.mockResolvedValue([
      { id: 'membershipId', role: 'owner' }
    ] as unknown as team_memberships[])
  })

  it('should create a site', async () => {
    const site = {
      id: 'siteId',
      domain: 'https://test-site.com',
      goals: [
        {
          id: 'goalId',
          event_name: 'test-goal'
        }
      ],
      shared_links: [
        {
          id: 'sharedLinkId',
          name: 'api-analytics',
          slug: 'test-slug'
        }
      ]
    } as unknown as sites
    prismaMock.sites.create.mockResolvedValue(site)
    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: {
        input: {
          domain: 'https://test-site.com',
          goals: ['test-goal']
        }
      }
    })
    expect(prismaMock.sites.create).toHaveBeenCalledWith({
      data: {
        domain: 'https://test-site.com',
        goals: {
          createMany: {
            data: [
              {
                event_name: 'test-goal',
                display_name: 'test-goal',
                inserted_at: date,
                updated_at: date
              }
            ]
          }
        },
        inserted_at: date,
        shared_links: {
          create: {
            inserted_at: date,
            name: 'api-analytics',
            slug: 'test-slug',
            updated_at: date
          }
        },
        teams: { connect: { id: BigInt(3) } },
        timezone: 'Etc/UTC',
        updated_at: date
      },
      include: {
        goals: true,
        shared_links: true
      }
    })
    expect(data).toEqual({
      data: {
        siteCreate: {
          data: {
            __typename: 'Site',
            domain: 'https://test-site.com',
            goals: [
              {
                __typename: 'SiteGoal',
                id: 'goalId',
                eventName: 'test-goal'
              }
            ],
            id: 'siteId',
            memberships: [
              {
                __typename: 'SiteMembership',
                id: 'membershipId',
                role: 'owner'
              }
            ],
            sharedLinks: [
              {
                __typename: 'SiteSharedLink',
                id: 'sharedLinkId',
                slug: 'test-slug'
              }
            ]
          }
        }
      }
    })
  })

  it('should list the members of the site team as its memberships', async () => {
    prismaMock.sites.create.mockResolvedValue({
      id: 'siteId',
      domain: 'https://test-site.com',
      goals: [],
      shared_links: []
    } as unknown as sites)

    await client({
      document: SITE_CREATE_MUTATION,
      variables: { input: { domain: 'https://test-site.com' } }
    })

    expect(prismaMock.team_memberships.findMany).toHaveBeenCalledWith({
      where: {
        teams: { sites: { some: { id: 'siteId' } } },
        role: { not: 'guest' }
      },
      orderBy: { id: 'asc' }
    })
  })

  it('should not create a site when the caller owns no team', async () => {
    prismaMock.team_memberships.findFirst.mockResolvedValue(null)

    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: { input: { domain: 'https://test-site.com' } }
    })

    expect(prismaMock.sites.create).not.toHaveBeenCalled()
    expect(data).toEqual({
      data: {
        siteCreate: {
          __typename: 'Error',
          message:
            'the API key user owns no Plausible team: create a site in the Plausible dashboard once, which creates one'
        }
      }
    })
  })

  it('should create a site without goals', async () => {
    const site = {
      id: 'siteId',
      domain: 'https://test-site.com',
      goals: [],
      shared_links: [
        {
          id: 'sharedLinkId',
          name: 'api-analytics',
          slug: 'test-slug'
        }
      ]
    } as unknown as sites
    prismaMock.sites.create.mockResolvedValue(site)
    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: {
        input: {
          domain: 'https://test-site.com'
        }
      }
    })
    expect(prismaMock.sites.create).toHaveBeenCalledWith({
      data: {
        domain: 'https://test-site.com',
        inserted_at: date,
        shared_links: {
          create: {
            inserted_at: date,
            name: 'api-analytics',
            slug: 'test-slug',
            updated_at: date
          }
        },
        teams: { connect: { id: BigInt(3) } },
        timezone: 'Etc/UTC',
        updated_at: date
      },
      include: {
        goals: true,
        shared_links: true
      }
    })
    expect(data).toEqual({
      data: {
        siteCreate: {
          data: {
            __typename: 'Site',
            domain: 'https://test-site.com',
            goals: [],
            id: 'siteId',
            memberships: [
              {
                __typename: 'SiteMembership',
                id: 'membershipId',
                role: 'owner'
              }
            ],
            sharedLinks: [
              {
                __typename: 'SiteSharedLink',
                id: 'sharedLinkId',
                slug: 'test-slug'
              }
            ]
          }
        }
      }
    })
  })

  it('should throw error when duplicate domain', async () => {
    prismaMock.sites.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`domain`)',
        {
          code: 'P2002',
          clientVersion: 'prismaVersion'
        }
      )
    )
    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: {
        input: {
          domain: 'https://test-site.com',
          goals: ['test-goal']
        }
      }
    })
    expect(data).toEqual({
      data: {
        siteCreate: {
          __typename: 'Error',
          message: 'domain already exists'
        }
      }
    })
  })

  it('should return the existing site if a user creates a site with a existing domain', async () => {
    const site = {
      id: 'siteId',
      domain: 'https://test-site.com',
      goals: [
        {
          id: 'goalId',
          event_name: 'test-goal'
        }
      ],
      shared_links: [
        {
          id: 'sharedLinkId',
          name: 'api-analytics',
          slug: 'test-slug'
        }
      ]
    } as unknown as sites
    prismaMock.sites.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed on the fields: (`domain`)',
        {
          code: 'P2002',
          clientVersion: 'prismaVersion'
        }
      )
    )
    prismaMock.sites.findFirst.mockResolvedValue(site)

    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: {
        input: {
          domain: 'https://test-site.com',
          goals: ['test-goal']
        }
      }
    })

    expect(prismaMock.sites.findFirst).toHaveBeenCalledWith({
      include: {
        goals: true,
        shared_links: true
      },
      where: {
        domain: 'https://test-site.com',
        teams: {
          team_memberships: { some: { user_id: 1, role: 'owner' } }
        }
      }
    })

    expect(data).toEqual({
      data: {
        siteCreate: {
          data: {
            __typename: 'Site',
            domain: 'https://test-site.com',
            goals: [
              {
                __typename: 'SiteGoal',
                id: 'goalId',
                eventName: 'test-goal'
              }
            ],
            id: 'siteId',
            memberships: [
              {
                __typename: 'SiteMembership',
                id: 'membershipId',
                role: 'owner'
              }
            ],
            sharedLinks: [
              {
                __typename: 'SiteSharedLink',
                id: 'sharedLinkId',
                slug: 'test-slug'
              }
            ]
          }
        }
      }
    })
  })

  describe('allowedEventProps', () => {
    const duplicateDomain = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed on the fields: (`domain`)',
      { code: 'P2002', clientVersion: 'prismaVersion' }
    )
    const existingSite = (allowedEventProps: string[] | null): sites =>
      ({
        id: 'siteId',
        domain: 'https://test-site.com',
        allowed_event_props: allowedEventProps,
        goals: [],
        shared_links: []
      }) as unknown as sites

    it('should allow the given props on a new site', async () => {
      prismaMock.sites.create.mockResolvedValue(existingSite(['region']))

      await client({
        document: SITE_CREATE_MUTATION,
        variables: {
          input: {
            domain: 'https://test-site.com',
            allowedEventProps: ['region', 'language']
          }
        }
      })

      expect(prismaMock.sites.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            allowed_event_props: ['region', 'language']
          })
        })
      )
    })

    it('should add the missing props to a site the user already owns', async () => {
      prismaMock.sites.create.mockRejectedValue(duplicateDomain)
      prismaMock.sites.findFirst.mockResolvedValue(existingSite(['source']))
      prismaMock.sites.update.mockResolvedValue(
        existingSite(['source', 'region'])
      )

      const data = await client({
        document: SITE_CREATE_MUTATION,
        variables: {
          input: {
            domain: 'https://test-site.com',
            allowedEventProps: ['region', 'source']
          }
        }
      })

      expect(prismaMock.sites.update).toHaveBeenCalledWith({
        include: { goals: true, shared_links: true },
        where: { id: 'siteId' },
        data: { allowed_event_props: ['source', 'region'], updated_at: date }
      })
      expect(data).toMatchObject({
        data: { siteCreate: { data: { id: 'siteId' } } }
      })
    })

    it('should allow every prop on an existing site that never set any', async () => {
      prismaMock.sites.create.mockRejectedValue(duplicateDomain)
      prismaMock.sites.findFirst.mockResolvedValue(existingSite(null))
      prismaMock.sites.update.mockResolvedValue(existingSite(['region']))

      await client({
        document: SITE_CREATE_MUTATION,
        variables: {
          input: {
            domain: 'https://test-site.com',
            allowedEventProps: ['region']
          }
        }
      })

      expect(prismaMock.sites.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { allowed_event_props: ['region'], updated_at: date }
        })
      )
    })

    it('should leave an existing site alone when every prop is already allowed', async () => {
      prismaMock.sites.create.mockRejectedValue(duplicateDomain)
      prismaMock.sites.findFirst.mockResolvedValue(
        existingSite(['region', 'language'])
      )

      await client({
        document: SITE_CREATE_MUTATION,
        variables: {
          input: {
            domain: 'https://test-site.com',
            allowedEventProps: ['region']
          }
        }
      })

      expect(prismaMock.sites.update).not.toHaveBeenCalled()
    })
  })

  it('should create a site without shared links when disableSharedLinks is true', async () => {
    const site = {
      id: 'siteId',
      domain: 'https://test-site.com',
      goals: [
        {
          id: 'goalId',
          event_name: 'test-goal'
        }
      ],
      shared_links: []
    } as unknown as sites
    prismaMock.sites.create.mockResolvedValue(site)
    const data = await client({
      document: SITE_CREATE_MUTATION,
      variables: {
        input: {
          domain: 'https://test-site.com',
          goals: ['test-goal'],
          disableSharedLinks: true
        }
      }
    })
    expect(prismaMock.sites.create).toHaveBeenCalledWith({
      data: {
        domain: 'https://test-site.com',
        goals: {
          createMany: {
            data: [
              {
                event_name: 'test-goal',
                display_name: 'test-goal',
                inserted_at: date,
                updated_at: date
              }
            ]
          }
        },
        inserted_at: date,
        shared_links: undefined,
        teams: { connect: { id: BigInt(3) } },
        timezone: 'Etc/UTC',
        updated_at: date
      },
      include: {
        goals: true,
        shared_links: true
      }
    })
    expect(data).toEqual({
      data: {
        siteCreate: {
          data: {
            __typename: 'Site',
            domain: 'https://test-site.com',
            goals: [
              {
                __typename: 'SiteGoal',
                id: 'goalId',
                eventName: 'test-goal'
              }
            ],
            id: 'siteId',
            memberships: [
              {
                __typename: 'SiteMembership',
                id: 'membershipId',
                role: 'owner'
              }
            ],
            sharedLinks: []
          }
        }
      }
    })
  })
})
