import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { parse } from 'graphql'
import { Observable, Observer } from 'rxjs'

import { DebounceLink } from '../DebounceLink'
import { MutationQueueLink } from '../MutationQueueLink'

import { MutationActivityLink } from './MutationActivityLink'

const mutation = parse(`
  mutation Save($id: ID, $input: SaveInput) {
    save(id: $id, input: $input)
  }
`)

describe('MutationActivityLink', () => {
  it.each([
    {
      name: 'an aliased Campaign creation with renamed variables',
      document: `mutation Create($form: CampaignCreateInput!) {
        created: campaignCreate(input: $form) { id }
      }`,
      variables: {
        form: {
          teamId: 'authorization-team',
          title: 'journey-b',
          defaultLanguageId: 'journey-b'
        }
      },
      data: { created: { id: 'new-campaign' } },
      targets: []
    },
    {
      name: 'literal Campaign creation arguments',
      document: `mutation Create {
        campaignCreate(input: { teamId: "authorization-team", title: "journey-b", defaultLanguageId: "journey-b" }) { id }
      }`,
      variables: {},
      data: { campaignCreate: { id: 'new-campaign' } },
      targets: []
    },
    {
      name: 'a Campaign creation combined with genuine shared writes',
      document: `mutation CreateAndRename {
        campaignCreate(input: { teamId: "authorization-team", title: "journey-b", defaultLanguageId: "journey-b" }) { id }
        journeyUpdate(id: "written-journey", input: { title: "journey-b" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        campaignCreate: { id: 'new-campaign' },
        journeyUpdate: { id: 'written-journey' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: ['written-journey', 'written-team', 'written-host']
    },
    {
      name: 'an aliased Default Journey replacement with renamed variables',
      document: `mutation Replace($collection: ID!, $form: JourneyCollectionUpdateInput!) {
        replaced: journeyCollectionUpdate(id: $collection, input: $form) { id journeys { id } }
      }`,
      variables: {
        collection: 'existing-collection',
        form: { journeyIds: ['journey-b'], title: 'authorization-team' }
      },
      data: {
        replaced: { id: 'existing-collection', journeys: [{ id: 'journey-b' }] }
      },
      targets: ['existing-collection']
    },
    {
      name: 'literal Default Journey replacement arguments',
      document: `mutation Replace {
        journeyCollectionUpdate(id: "existing-collection", input: { journeyIds: ["journey-b"], title: "authorization-team" }) { id journeys { id } }
      }`,
      variables: {},
      data: {
        journeyCollectionUpdate: {
          id: 'existing-collection',
          journeys: [{ id: 'journey-b' }]
        }
      },
      targets: ['existing-collection']
    },
    {
      name: 'a Default Journey replacement combined with genuine shared writes',
      document: `mutation ReplaceAndRename {
        journeyCollectionUpdate(id: "existing-collection", input: { journeyIds: ["journey-b"] }) { id journeys { id } }
        journeyUpdate(id: "written-journey", input: { title: "journey-b" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyCollectionUpdate: {
          id: 'existing-collection',
          journeys: [{ id: 'journey-b' }]
        },
        journeyUpdate: { id: 'written-journey' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: [
        'existing-collection',
        'written-journey',
        'written-team',
        'written-host'
      ]
    },
    {
      name: 'an aliased Campaign image file allocation with renamed variables',
      document: `mutation Allocate($team: ID!, $journey: ID, $form: ImageInput) {
        allocated: createCloudflareUploadByFile(teamId: $team, journeyId: $journey, input: $form) { id uploadUrl }
      }`,
      variables: {
        team: 'authorization-team',
        journey: 'journey-b',
        form: { videoId: 'journey-b' }
      },
      data: { allocated: { id: 'image', uploadUrl: 'upload-url' } },
      targets: []
    },
    {
      name: 'literal Campaign image file allocation arguments',
      document: `mutation Allocate {
        createCloudflareUploadByFile(teamId: "authorization-team", journeyId: "journey-b", input: { videoId: "journey-b" }) { id uploadUrl }
      }`,
      variables: {},
      data: {
        createCloudflareUploadByFile: { id: 'image', uploadUrl: 'upload-url' }
      },
      targets: []
    },
    {
      name: 'a Campaign image file allocation combined with genuine shared writes',
      document: `mutation AllocateAndRename {
        createCloudflareUploadByFile(teamId: "authorization-team", journeyId: "journey-b") { id uploadUrl }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
        journeyUpdate(id: "written-journey", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        createCloudflareUploadByFile: { id: 'image', uploadUrl: 'upload-url' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' },
        journeyUpdate: { id: 'written-journey' }
      },
      targets: ['written-team', 'written-host', 'written-journey']
    },
    {
      name: 'an aliased Default Journey selection with renamed variables',
      document: `mutation Select($form: JourneyCollectionCreateInput!, $route: CustomDomainUpdateInput!) {
        selected: journeyCollectionCreate(input: $form) { id journeys { id title } }
        routed: customDomainUpdate(id: "domain", input: $route) { id }
      }`,
      variables: {
        form: {
          id: 'collection',
          teamId: 'authorization-team',
          title: 'journey-b',
          journeyIds: ['selected-journey']
        },
        route: { journeyCollectionId: 'journey-b' }
      },
      data: {
        selected: {
          id: 'collection',
          journeys: [{ id: 'selected-journey', title: 'Selected' }]
        },
        routed: { id: 'domain' }
      },
      targets: ['selected-journey']
    },
    {
      name: 'literal Default Journey selection inputs',
      document: `mutation Select {
        journeyCollectionCreate(input: { teamId: "authorization-team", title: "journey-b", journeyIds: ["selected-journey"] }) { id journeys { id title } }
      }`,
      variables: {},
      data: {
        journeyCollectionCreate: {
          id: 'collection',
          journeys: [{ id: 'selected-journey', title: 'Selected' }]
        }
      },
      targets: ['selected-journey']
    },
    {
      name: 'a Default Journey selection combined with genuine shared writes',
      document: `mutation SelectAndRename {
        journeyCollectionCreate(input: { teamId: "authorization-team", title: "journey-b", journeyIds: ["selected-journey"] }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyCollectionCreate: { id: 'collection' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: ['selected-journey', 'written-team', 'written-host']
    },
    {
      name: 'an aliased QR generation with renamed variables',
      document: `mutation Generate($form: QrCodeCreateInput!) {
        generated: qrCodeCreate(input: $form) { id }
      }`,
      variables: {
        form: { journeyId: 'journey-b', teamId: 'authorization-team' }
      },
      data: { generated: { id: 'qr-code' } },
      targets: []
    },
    {
      name: 'literal QR generation inputs',
      document: `mutation Generate {
        qrCodeCreate(input: { journeyId: "journey-b", teamId: "authorization-team" }) { id }
      }`,
      variables: {},
      data: { qrCodeCreate: { id: 'qr-code' } },
      targets: []
    },
    {
      name: 'QR generation combined with genuine shared writes',
      document: `mutation GenerateAndRename {
        qrCodeCreate(input: { journeyId: "journey-b", teamId: "authorization-team" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        qrCodeCreate: { id: 'qr-code' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: ['written-team', 'written-host']
    },
    {
      name: 'an aliased Campaign image URL upload with renamed variables',
      document: `mutation Upload($team: ID!, $journey: ID, $source: String!) {
        uploaded: createCloudflareUploadByUrl(teamId: $team, journeyId: $journey, url: $source) { id url }
      }`,
      variables: {
        team: 'authorization-team',
        journey: 'journey-b',
        source: 'journey-b'
      },
      data: { uploaded: { id: 'image', url: 'image-url' } },
      targets: []
    },
    {
      name: 'literal Campaign image URL upload arguments',
      document: `mutation Upload {
        createCloudflareUploadByUrl(teamId: "authorization-team", journeyId: "journey-b", url: "journey-b") { id url }
      }`,
      variables: {},
      data: { createCloudflareUploadByUrl: { id: 'image', url: 'image-url' } },
      targets: []
    },
    {
      name: 'a Campaign image URL upload combined with genuine shared writes',
      document: `mutation UploadAndRename {
        createCloudflareUploadByUrl(teamId: "authorization-team", url: "journey-b") { id url }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
        journeyUpdate(id: "written-journey", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        createCloudflareUploadByUrl: { id: 'image', url: 'image-url' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' },
        journeyUpdate: { id: 'written-journey' }
      },
      targets: ['written-team', 'written-host', 'written-journey']
    },
    {
      name: 'an aliased Custom Domain connection with renamed variables',
      document: `mutation Connect($form: CustomDomainCreateInput!) {
        connected: customDomainCreate(input: $form) { id }
      }`,
      variables: {
        form: { teamId: 'authorization-team', name: 'journey-b' }
      },
      data: { connected: { id: 'new-domain' } },
      targets: []
    },
    {
      name: 'literal Custom Domain connection arguments',
      document: `mutation Connect {
        customDomainCreate(input: { teamId: "authorization-team", name: "journey-b" }) { id }
      }`,
      variables: {},
      data: { customDomainCreate: { id: 'new-domain' } },
      targets: []
    },
    {
      name: 'a Custom Domain connection combined with real shared writes',
      document: `mutation ConnectAndRename {
        customDomainCreate(input: { teamId: "authorization-team", name: "journey-b" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        customDomainCreate: { id: 'new-domain' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: ['written-team', 'written-host']
    },
    {
      name: 'an aliased Team invitation with renamed variables',
      document: `mutation Invite($team: ID!, $form: UserTeamInviteCreateInput) {
        invited: userTeamInviteCreate(teamId: $team, input: $form) { id }
      }`,
      variables: {
        team: 'authorization-team',
        form: { email: 'journey-b' }
      },
      data: { invited: { id: 'new-invite' } },
      targets: []
    },
    {
      name: 'literal Team invitation arguments',
      document: `mutation Invite {
        userTeamInviteCreate(teamId: "authorization-team", input: { email: "journey-b" }) { id }
      }`,
      variables: {},
      data: { userTeamInviteCreate: { id: 'new-invite' } },
      targets: []
    },
    {
      name: 'a Team invitation combined with real shared writes',
      document: `mutation InviteAndRename {
        userTeamInviteCreate(teamId: "authorization-team", input: { email: "journey-b" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        userTeamInviteCreate: { id: 'new-invite' },
        teamUpdate: { id: 'written-team' },
        hostUpdate: { id: 'written-host' }
      },
      targets: ['written-team', 'written-host']
    },
    {
      name: 'an aliased Journey creation with renamed variables',
      document: `mutation Create($team: ID!, $form: JourneyCreateInput!) {
        created: journeyCreate(teamId: $team, input: $form) { id }
      }`,
      variables: {
        team: 'authorization-team',
        form: {
          id: 'created-journey',
          title: 'journey-b',
          description: 'authorization-team',
          languageId: 'journey-b'
        }
      },
      data: { created: { id: 'created-journey' } },
      targets: ['created-journey']
    },
    {
      name: 'literal Journey creation without a client ID',
      document: `mutation Create {
        journeyCreate(teamId: "authorization-team", input: { title: "journey-b", languageId: "journey-b" }) { id }
      }`,
      variables: {},
      data: { journeyCreate: { id: 'created-journey' } },
      targets: []
    },
    {
      name: 'literal Journey creation combined with owned records and shared writes',
      document: `mutation CreateAndRename {
        journeyCreate(teamId: "authorization-team", input: { id: "created-journey", title: "journey-b", languageId: "journey-b" }) { id }
        stepBlockCreate(input: { id: "created-step", journeyId: "created-journey" }) { id }
        cardBlockCreate(input: { id: "created-card", parentBlockId: "created-step", journeyId: "created-journey" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "journey-b" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyCreate: { id: 'created-journey' },
        stepBlockCreate: { id: 'created-step' },
        cardBlockCreate: { id: 'created-card' },
        hostUpdate: { id: 'written-host' },
        teamUpdate: { id: 'written-team' }
      },
      targets: [
        'created-journey',
        'created-step',
        'created-card',
        'written-host',
        'written-team'
      ]
    },
    {
      name: 'renamed variables and an aliased Host field',
      document: `mutation Rename($host: ID!, $team: ID!, $input: HostUpdateInput) {
        renamed: hostUpdate(id: $host, teamId: $team, input: $input) { id }
      }`,
      variables: {
        host: 'host-a',
        team: 'authorization-team',
        input: { title: 'journey-b' }
      },
      data: { renamed: { id: 'host-a' } },
      targets: ['host-a']
    },
    {
      name: 'literal Host arguments',
      document: `mutation Rename {
        hostUpdate(id: "host-a", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: { hostUpdate: { id: 'host-a' } },
      targets: ['host-a']
    },
    {
      name: 'an aliased Host creation with renamed variables',
      document: `mutation Create($team: ID!, $form: HostCreateInput!) {
        created: hostCreate(teamId: $team, input: $form) { id }
      }`,
      variables: {
        team: 'authorization-team',
        form: { title: 'journey-b', location: 'authorization-team' }
      },
      data: { created: { id: 'new-host' } },
      targets: []
    },
    {
      name: 'literal Host creation combined with a Journey assignment',
      document: `mutation CreateAndAssign {
        hostCreate(teamId: "authorization-team", input: { title: "journey-b" }) { id }
        journeyUpdate(id: "journey-a", input: { hostId: "new-host" }) { id }
      }`,
      variables: {},
      data: {
        hostCreate: { id: 'new-host' },
        journeyUpdate: { id: 'journey-a' }
      },
      targets: ['journey-a']
    },
    {
      name: 'an aliased Journey duplication with renamed variables',
      document: `mutation Duplicate($source: ID!, $destination: ID!) {
        copied: journeyDuplicate(id: $source, teamId: $destination) { id }
      }`,
      variables: { source: 'journey-b', destination: 'authorization-team' },
      data: { copied: { id: 'new-journey' } },
      targets: []
    },
    {
      name: 'literal Journey duplication combined with a Team rename',
      document: `mutation DuplicateAndRename {
        journeyDuplicate(id: "journey-b", teamId: "authorization-team") { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyDuplicate: { id: 'new-journey' },
        teamUpdate: { id: 'written-team' }
      },
      targets: ['written-team']
    },
    {
      name: 'an aliased Journey assignment with renamed variables',
      document: `mutation Assign($journey: ID!, $assignment: JourneyUpdateInput!) {
        assigned: journeyUpdate(id: $journey, input: $assignment) { id }
      }`,
      variables: { journey: 'journey-a', assignment: { hostId: 'journey-b' } },
      data: { assigned: { id: 'journey-a' } },
      targets: ['journey-a']
    },
    {
      name: 'literal Journey assignment combined with a Host rename',
      document: `mutation AssignAndRename {
        journeyUpdate(id: "journey-a", input: { hostId: "journey-b", title: "authorization-team" }) { id }
        hostUpdate(id: "host-a", teamId: "authorization-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyUpdate: { id: 'journey-a' },
        hostUpdate: { id: 'host-a' }
      },
      targets: ['journey-a', 'host-a']
    },
    {
      name: 'an aliased Host deletion with renamed variables',
      document: `mutation Delete($host: ID!, $team: ID!) {
        deleted: hostDelete(id: $host, teamId: $team) { id }
      }`,
      variables: { host: 'host-a', team: 'authorization-team' },
      data: { deleted: { id: 'host-a' } },
      targets: ['host-a']
    },
    {
      name: 'literal Host deletion arguments',
      document: `mutation Delete {
        hostDelete(id: "host-a", teamId: "authorization-team") { id }
      }`,
      variables: {},
      data: { hostDelete: { id: 'host-a' } },
      targets: ['host-a']
    },
    {
      name: 'an aliased profile preference with a renamed variable',
      document: `mutation Preference($preference: JourneyProfileUpdateInput!) {
        saved: journeyProfileUpdate(input: $preference) { id }
      }`,
      variables: { preference: { lastActiveTeamId: 'authorization-team' } },
      data: { saved: { id: 'profile-a' } },
      targets: []
    },
    {
      name: 'a literal profile preference combined with a real Team rename',
      document: `mutation PreferenceAndRename {
        journeyProfileUpdate(input: { lastActiveTeamId: "authorization-team" }) { id }
        teamUpdate(id: "written-team", input: { title: "journey-b" }) { id }
      }`,
      variables: {},
      data: {
        journeyProfileUpdate: { id: 'profile-a' },
        teamUpdate: { id: 'written-team' }
      },
      targets: ['written-team']
    },
    {
      name: 'a Host rename combined with a real Team rename',
      document: `mutation Rename($host: ID!, $authorizationTeam: ID!, $writtenTeam: ID!) {
        hostUpdate(id: $host, teamId: $authorizationTeam, input: { title: "journey-b" }) { id }
        teamUpdate(id: $writtenTeam, input: { title: "New team" }) { id }
      }`,
      variables: {
        host: 'host-a',
        authorizationTeam: 'authorization-team',
        writtenTeam: 'written-team'
      },
      data: {
        hostUpdate: { id: 'host-a' },
        teamUpdate: { id: 'written-team' }
      },
      targets: ['host-a', 'written-team']
    }
  ])(
    'tracks write targets for $name',
    async ({ document, variables, data, targets }) => {
      const activity = new MutationActivityLink()
      let observer: Observer<ApolloLink.Result> | undefined
      const client = new ApolloClient({
        cache: new InMemoryCache(),
        link: ApolloLink.from([
          activity,
          new ApolloLink(
            () =>
              new Observable((sink) => {
                observer = sink
              })
          )
        ])
      })
      const save = client.mutate({ mutation: parse(document), variables })
      for (const id of targets)
        expect(activity.snapshot(new Set([id]))).toMatchObject({
          pending: 1,
          settled: 0
        })
      const unrelated = new Set([
        'authorization-team',
        'journey-b',
        'new-host',
        'new-journey'
      ])
      expect(activity.snapshot(unrelated)).toMatchObject({
        pending: 0,
        settled: 0
      })
      observer?.next({ data })
      observer?.complete()
      expect(await save).toMatchObject({ data })
      for (const id of targets)
        expect(activity.snapshot(new Set([id]))).toMatchObject({
          pending: 0,
          settled: 1
        })
      expect(activity.snapshot(unrelated)).toMatchObject({
        pending: 0,
        settled: 0
      })
      client.stop()
    }
  )

  it('combines resolved Journey context with actual mutation targets without collecting the URL as a Journey ID', async () => {
    const activity = new MutationActivityLink()
    let observer: Observer<ApolloLink.Result> | undefined
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new ApolloLink(
          () =>
            new Observable((sink) => {
              observer = sink
            })
        )
      ])
    })
    const save = client.mutate({
      mutation: parse(`mutation Combined {
        linked: campaignRegionLanguageUpdate(id: "share-language", input: { url: "https://example.com/slug" }) { id }
        teamUpdate(id: "written-team", input: { title: "form-value" }) { id }
        hostUpdate(id: "written-host", teamId: "authorization-team", input: { title: "form-value" }) { id }
      }`),
      context: {
        editorSnapshotWriteIds: ['resolved-journey', 'another-resolved-journey']
      }
    })
    const targets = [
      'resolved-journey',
      'another-resolved-journey',
      'written-team',
      'written-host'
    ]
    for (const id of targets)
      expect(activity.snapshot(new Set([id]))).toMatchObject({
        pending: 1,
        settled: 0
      })
    const unrelated = new Set([
      'unrelated-journey',
      'authorization-team',
      'form-value'
    ])
    expect(activity.snapshot(unrelated)).toMatchObject({
      pending: 0,
      settled: 0
    })
    const data = {
      linked: { id: 'share-language' },
      teamUpdate: { id: 'written-team' },
      hostUpdate: { id: 'written-host' }
    }
    observer?.next({ data })
    observer?.complete()
    expect(await save).toMatchObject({ data })
    for (const id of targets)
      expect(activity.snapshot(new Set([id]))).toMatchObject({
        pending: 0,
        settled: 1
      })
    expect(activity.snapshot(unrelated)).toMatchObject({
      pending: 0,
      settled: 0
    })
    client.stop()
  })

  it('retains settlement for references first discovered after a write completes', async () => {
    const activity = new MutationActivityLink()
    let observer: Observer<ApolloLink.Result> | undefined
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new ApolloLink(
          () =>
            new Observable((sink) => {
              observer = sink
            })
        )
      ])
    })
    const before = activity.snapshot()
    const save = client.mutate({
      mutation,
      variables: { id: 'shared-host', teamId: 'team-a' }
    })
    observer?.next({ data: { save: true } })
    observer?.complete()
    await save
    expect(
      activity.snapshot(new Set(['journey-b', 'shared-host']))
    ).toMatchObject({ pending: 0, settled: before.settled + 1 })
    expect(activity.snapshot(new Set(['unrelated-journey']))).toMatchObject({
      pending: 0,
      settled: before.settled
    })
    client.stop()
  })

  it('scopes pending writes and settlement to journey and nested block references', async () => {
    const activity = new MutationActivityLink()
    const observers: Observer<ApolloLink.Result>[] = []
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new MutationQueueLink(),
        new ApolloLink(
          () =>
            new Observable((observer) => {
              observers.push(observer)
            })
        )
      ])
    })
    const journeyA = new Set(['journey-a'])
    const journeyB = new Set(['journey-b', 'heading-b'])
    const first = client.mutate({ mutation, variables: { id: 'journey-a' } })
    const queued = client.mutate({
      mutation,
      variables: { input: { blocks: [{ id: 'heading-b' }] } }
    })
    expect(observers).toHaveLength(1)
    expect(activity.snapshot(journeyA)).toMatchObject({
      pending: 1,
      settled: 0
    })
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 0
    })
    observers[0].next({ data: { save: true } })
    observers[0].complete()
    await first
    expect(observers).toHaveLength(2)
    expect(activity.snapshot(journeyA)).toMatchObject({
      pending: 0,
      settled: 1
    })
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 0
    })
    const contextWrite = client.mutate({
      mutation,
      context: { editorSnapshotJourneyId: 'journey-b', skipQueue: true }
    })
    const rejected = expect(contextWrite).rejects.toThrow('denied')
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 2,
      settled: 0
    })
    observers[2].error(new Error('denied'))
    await rejected
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 1,
      settled: 2
    })
    observers[1].next({ data: { save: true } })
    observers[1].complete()
    await queued
    expect(activity.snapshot(journeyB)).toMatchObject({
      pending: 0,
      settled: 3
    })
    expect(activity.snapshot()).toEqual({ pending: 0, revision: 3, settled: 3 })
    client.stop()
  })

  it('tracks debounced and queued writes until they settle, including skipped queues', async () => {
    const activity = new MutationActivityLink()
    const observers: Observer<ApolloLink.Result>[] = []
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: ApolloLink.from([
        activity,
        new DebounceLink(1),
        new MutationQueueLink(),
        new ApolloLink(
          () =>
            new Observable((observer) => {
              observers.push(observer)
            })
        )
      ])
    })

    const first = client.mutate({ mutation, context: { debounceKey: 'text' } })
    const second = client.mutate({ mutation })
    const skipped = client.mutate({ mutation, context: { skipQueue: true } })
    const failed = expect(skipped).rejects.toThrow('failed')
    expect(activity.snapshot()).toEqual({
      pending: 3,
      revision: 3,
      settled: 0
    })
    await new Promise((resolve) => setTimeout(resolve, 10))

    observers[0].next({ data: { save: true } })
    observers[0].complete()
    await second
    expect(activity.snapshot()).toEqual({
      pending: 2,
      revision: 3,
      settled: 1
    })
    observers[1].error(new Error('failed'))
    await failed
    observers[2].next({ data: { save: true } })
    observers[2].complete()
    await first
    expect(activity.snapshot()).toEqual({
      pending: 0,
      revision: 3,
      settled: 3
    })
  })
})
