import { ApolloClient, ApolloLink, InMemoryCache, gql } from '@apollo/client'
import { Observable, Observer } from 'rxjs'

import { JOURNEY_DUPLICATE } from '@core/journeys/ui/useJourneyDuplicateMutation'
import { UPDATE_LAST_ACTIVE_TEAM_ID } from '@core/journeys/ui/useUpdateLastActiveTeamIdMutation'

import { campaign, eurEnglish } from '../../components/CampaignEditor/data'
import { TYPOGRAPHY_BLOCK_UPDATE_CONTENT } from '../../components/Editor/Slider/Content/Canvas/InlineEditWrapper/TypographyEdit/TypographyEdit'
import { DELETE_HOST } from '../../components/Editor/Slider/Settings/CanvasDetails/JourneyAppearance/Host/HostForm/HostForm'
import { QR_CODE_CREATE } from '../../components/Editor/Toolbar/Items/ShareItem/QrCodeDialog/QrCodeDialog'
import { GET_JOURNEY_PUBLISH_PERMISSION } from '../../components/Editor/Toolbar/PublishButton/PublishButton'
import {
  CREATE_JOURNEY_COLLECTION,
  UPDATE_JOURNEY_COLLECTION
} from '../../components/Team/CustomDomainDialog/DefaultJourneyForm/DefaultJourneyForm'
import { CREATE_CUSTOM_DOMAIN } from '../../components/Team/CustomDomainDialog/DomainNameForm/DomainNameForm'
import { USER_TEAM_INVITE_CREATE } from '../../components/Team/UserTeamInviteForm/UserTeamInviteForm'
import { ADMIN_JOURNEY_UPDATE_SUBSCRIPTION } from '../useAdminJourneyQuery/useAdminJourneyQuery'
import { CAMPAIGN_CREATE } from '../useCampaignCreateMutation'
import { CAMPAIGN_REGION_LANGUAGE_SNAPSHOT_REFRESH } from '../useCampaignRegionLanguageSnapshotRefreshMutation'
import { CAMPAIGN_REGION_LANGUAGE_UPDATE } from '../useCampaignRegionLanguageUpdateMutation'
import { CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_FILE } from '../useCloudflareTeamUploadByFileMutation/useCloudflareTeamUploadByFileMutation'
import { CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_URL } from '../useCloudflareTeamUploadByUrlMutation/useCloudflareTeamUploadByUrlMutation'
import { CREATE_HOST } from '../useHostCreateMutation/useHostCreateMutation'
import { UPDATE_HOST } from '../useHostUpdateMutation/useHostUpdateMutation'
import { JOURNEY_NOTIFICATION_UPDATE } from '../useJourneyNotificationUpdate/useJourneyNotificationUpdate'
import { UPDATE_JOURNEY_HOST } from '../useUpdateJourneyHostMutation/useUpdateJourneyHostMutation'

import { DebounceLink } from './DebounceLink'
import { EditorSnapshotLink, editorDispatchLink } from './EditorSnapshotLink'

const QUERY = gql`
  query EditorBlock($id: ID!) {
    block(id: $id) {
      id
      content
    }
  }
`
const block = (content: string) => ({
  __typename: 'TypographyBlock',
  id: 'heading',
  content
})
function setup(debounce = false) {
  const snapshots = new EditorSnapshotLink()
  const transport =
    vi.fn<(operation: ApolloLink.Operation) => Observable<ApolloLink.Result>>()
  let observer: Observer<ApolloLink.Result> | undefined
  transport.mockImplementation(
    () =>
      new Observable((sink) => {
        observer = sink
      })
  )
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      snapshots,
      ...(debounce ? [new DebounceLink(500)] : []),
      editorDispatchLink,
      new ApolloLink(transport)
    ])
  })
  client.cache.writeQuery({
    query: QUERY,
    variables: { id: 'heading' },
    data: { block: block('Original') }
  })
  return {
    client,
    snapshots,
    transport,
    respond: (data: ApolloLink.Result) => {
      observer?.next(data)
      observer?.complete()
    },
    replace: () =>
      snapshots.replace(
        'journey',
        new Set(['heading']),
        () =>
          client.cache.writeQuery({
            query: QUERY,
            variables: { id: 'heading' },
            data: { block: block('Agent') }
          }),
        client.cache,
        [QUERY]
      ),
    read: () =>
      client.cache.readQuery({
        query: QUERY,
        variables: { id: 'heading' },
        optimistic: true
      })
  }
}

describe('editor snapshot response ordering', () => {
  afterEach(() => vi.useRealTimers())

  it('tracks a resolved Share Language Journey across snapshot replacement and preserves the link result', async () => {
    const view = setup()
    const mutation = gql`
      mutation Link($id: ID!, $input: CampaignRegionLanguageUpdateInput!) {
        campaignRegionLanguageUpdate(id: $id, input: $input) {
          id
          journey {
            id
            title
          }
        }
      }
    `
    const linkedRefresh = vi.fn()
    const unrelatedRefresh = vi.fn()
    view.snapshots.onSettled('journey-b', linkedRefresh)
    view.snapshots.onSettled('journey-c', unrelatedRefresh)
    const save = view.client.mutate({
      mutation,
      variables: {
        id: 'share-language',
        input: { url: 'https://public.example/slug' }
      },
      context: { editorSnapshotWriteIds: ['journey-b'] }
    })
    view.snapshots.replace(
      'journey-c',
      new Set(['journey-c']),
      () => undefined,
      view.client.cache,
      []
    )
    view.snapshots.replace(
      'journey-b',
      new Set(['journey-b']),
      () => undefined,
      view.client.cache,
      []
    )
    expect(linkedRefresh).not.toHaveBeenCalled()
    const data = {
      campaignRegionLanguageUpdate: {
        id: 'share-language',
        journey: { id: 'journey-b', title: 'Linked title' }
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(linkedRefresh).toHaveBeenCalledTimes(1)
    expect(unrelatedRefresh).not.toHaveBeenCalled()
    view.client.stop()
  })

  it.each(['refresh', 'restore', 'link'] as const)(
    'tracks the linked Journey across snapshot replacement for Share Language %s and preserves its result',
    async (action) => {
      const view = setup()
      const linkedRefresh = vi.fn()
      const unrelatedRefresh = vi.fn()
      const journeyId = eurEnglish.journey!.id
      view.snapshots.onSettled(journeyId, linkedRefresh)
      view.snapshots.onSettled('unrelated-journey', unrelatedRefresh)
      const save = view.client.mutate({
        mutation:
          action === 'refresh'
            ? CAMPAIGN_REGION_LANGUAGE_SNAPSHOT_REFRESH
            : CAMPAIGN_REGION_LANGUAGE_UPDATE,
        variables:
          action === 'refresh'
            ? { id: eurEnglish.id, expectedJourneyId: journeyId }
            : {
                id: eurEnglish.id,
                ...(action === 'link'
                  ? {
                      expectedUrlJourneyId: journeyId,
                      input: { url: 'https://your.nextstep.is/linked' }
                    }
                  : {
                      expectedJourneyId: journeyId,
                      input: {
                        title: 'Restored text',
                        description: 'Restored description',
                        snapshotEdited: true
                      }
                    })
              },
        context: { editorSnapshotWriteIds: [journeyId] }
      })
      for (const id of [journeyId, 'unrelated-journey'])
        view.snapshots.replace(
          id,
          new Set([id]),
          () => undefined,
          view.client.cache,
          []
        )
      expect(linkedRefresh).not.toHaveBeenCalled()
      const data = {
        [action === 'refresh'
          ? 'campaignRegionLanguageSnapshotRefresh'
          : 'campaignRegionLanguageUpdate']: eurEnglish
      }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(linkedRefresh).toHaveBeenCalledTimes(1)
      expect(unrelatedRefresh).not.toHaveBeenCalled()
      view.client.stop()
    }
  )

  it('preserves a Campaign creation result without refreshing for Team or form fields', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: CAMPAIGN_CREATE,
      variables: {
        input: {
          teamId: 'heading',
          title: 'heading',
          defaultLanguageId: 'heading'
        }
      }
    })
    view.replace()
    const data = {
      campaignCreate: {
        ...campaign,
        id: 'new-campaign',
        teamId: 'heading',
        team: { ...campaign.team, id: 'heading' },
        title: 'heading'
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it.each(['heading', 'existing-collection'])(
    'tracks Default Journey replacement collection %s without refreshing for membership or form fields',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const save = view.client.mutate({
        mutation: UPDATE_JOURNEY_COLLECTION,
        variables: {
          id,
          input: { journeyIds: ['heading'], title: 'heading' }
        }
      })
      view.replace()
      const data = {
        journeyCollectionUpdate: {
          __typename: 'JourneyCollection',
          id,
          journeys: [{ __typename: 'Journey', id: 'heading' }]
        }
      }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).toHaveBeenCalledTimes(Number(id === 'heading'))
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it.each(['heading', 'selected-journey'])(
    'refreshes for Default Journey selection of %s only when the response writes that Journey',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const save = view.client.mutate({
        mutation: CREATE_JOURNEY_COLLECTION,
        variables: {
          journeyCollectionInput: {
            id: 'collection',
            teamId: 'heading',
            title: 'heading',
            journeyIds: [id]
          },
          customDomainId: 'domain',
          customDomainUpdateInput: { journeyCollectionId: 'collection' }
        }
      })
      view.replace()
      const collection = {
        __typename: 'JourneyCollection',
        id: 'collection',
        journeys: [{ __typename: 'Journey', id, title: 'Confirmed title' }]
      }
      const data = {
        journeyCollectionCreate: collection,
        customDomainUpdate: {
          __typename: 'CustomDomain',
          id: 'domain',
          journeyCollection: collection
        }
      }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).toHaveBeenCalledTimes(Number(id === 'heading'))
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it.each(['QR generation', 'Campaign image URL upload'])(
    'preserves the %s result without refreshing a matching ownership ID',
    async (write) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const qrCode = write === 'QR generation'
      const save = view.client.mutate({
        mutation: qrCode
          ? QR_CODE_CREATE
          : CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_URL,
        variables: qrCode
          ? { input: { teamId: 'heading', journeyId: 'heading' } }
          : { teamId: 'heading', journeyId: 'heading', url: 'heading' }
      })
      view.replace()
      const data = qrCode
        ? {
            qrCodeCreate: {
              __typename: 'QrCode',
              id: 'qr-code',
              toJourneyId: 'heading',
              shortLink: {
                __typename: 'ShortLink',
                id: 'short-link',
                pathname: 'qr-code',
                to: 'heading',
                domain: {
                  __typename: 'ShortLinkDomain',
                  hostname: 'example.com'
                }
              }
            }
          }
        : {
            createCloudflareUploadByUrl: {
              __typename: 'CloudflareImage',
              id: 'image',
              url: 'image-url'
            }
          }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).not.toHaveBeenCalled()
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it('preserves a Campaign image file allocation result without refreshing the Team snapshot', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: CREATE_CLOUDFLARE_TEAM_UPLOAD_BY_FILE,
      variables: { teamId: 'heading' }
    })
    view.replace()
    const data = {
      createCloudflareUploadByFile: {
        __typename: 'CloudflareImage',
        id: 'new-image',
        uploadUrl: 'https://upload.imagedelivery.net/new-image'
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it('preserves a Custom Domain connection result without refreshing the Team snapshot', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: CREATE_CUSTOM_DOMAIN,
      variables: { input: { teamId: 'heading', name: 'heading' } }
    })
    view.replace()
    const data = {
      customDomainCreate: {
        __typename: 'CustomDomain',
        id: 'new-domain',
        name: 'heading',
        apexName: 'example.com',
        journeyCollection: null
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it('preserves a Team invitation result without refreshing the Team snapshot', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: USER_TEAM_INVITE_CREATE,
      variables: { teamId: 'heading', input: { email: 'heading' } }
    })
    view.replace()
    const data = {
      userTeamInviteCreate: {
        __typename: 'UserTeamInvite',
        id: 'new-invite',
        email: 'heading',
        teamId: 'heading'
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it.each(['heading', 'created-journey'])(
    'refreshes for Journey creation %s only when the snapshot contains its new ID',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const save = view.client.mutate({
        mutation: gql`
          mutation Create($team: ID!, $form: JourneyCreateInput!) {
            created: journeyCreate(teamId: $team, input: $form) {
              id
            }
          }
        `,
        variables: {
          team: 'heading',
          form: { id, title: 'heading', languageId: 'heading' }
        }
      })
      view.replace()
      const data = { created: { __typename: 'Journey', id } }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).toHaveBeenCalledTimes(Number(id === 'heading'))
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it.each(['heading', 'source-journey'])(
    'preserves duplication of %s into the snapshot Team without refreshing',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const save = view.client.mutate({
        mutation: JOURNEY_DUPLICATE,
        variables: { id, teamId: 'heading' }
      })
      view.replace()
      const data = {
        journeyDuplicate: {
          __typename: 'Journey',
          id: 'new-journey',
          template: false
        }
      }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).not.toHaveBeenCalled()
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it('preserves assignment of the snapshot Host to another Journey without refreshing', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: UPDATE_JOURNEY_HOST,
      variables: { id: 'other-journey', input: { hostId: 'heading' } }
    })
    view.replace()
    const data = {
      journeyUpdate: {
        __typename: 'Journey',
        id: 'other-journey',
        host: { __typename: 'Host', id: 'heading' }
      }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it('does not refresh for Host creation referencing the snapshot Team and form text', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: CREATE_HOST,
      variables: {
        teamId: 'heading',
        input: { title: 'heading', location: 'heading' }
      }
    })
    view.replace()
    const data = {
      hostCreate: { __typename: 'Host', id: 'new-host', title: 'heading' }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it('does not refresh for a profile preference referencing the snapshot Team', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const save = view.client.mutate({
      mutation: UPDATE_LAST_ACTIVE_TEAM_ID,
      variables: { input: { lastActiveTeamId: 'heading' } }
    })
    view.replace()
    const data = {
      journeyProfileUpdate: { __typename: 'JourneyProfile', id: 'profile' }
    }
    view.respond({ data })
    expect(await save).toMatchObject({ data })
    expect(settled).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.client.stop()
  })

  it.each(['heading', 'other-host'])(
    'refreshes for a deleted Host %s only when the snapshot contains that Host',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const save = view.client.mutate({
        mutation: DELETE_HOST,
        variables: { id, teamId: 'heading' }
      })
      view.replace()
      const data = { hostDelete: { __typename: 'Host', id } }
      view.respond({ data })
      expect(await save).toMatchObject({ data })
      expect(settled).toHaveBeenCalledTimes(Number(id === 'heading'))
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it.each(['heading', 'other-host'])(
    'refreshes for a Host target %s only when the snapshot contains that Host',
    async (id) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const hostUpdate = {
        __typename: 'Host',
        id,
        title: 'Confirmed name',
        location: null,
        src1: null,
        src2: null
      }
      const save = view.client.mutate({
        mutation: UPDATE_HOST,
        variables: { id, teamId: 'heading', input: { title: 'Confirmed name' } }
      })
      view.replace()
      expect(settled).not.toHaveBeenCalled()
      view.respond({ data: { hostUpdate } })
      expect(await save).toMatchObject({ data: { hostUpdate } })
      expect(settled).toHaveBeenCalledTimes(Number(id === 'heading'))
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
      view.client.stop()
    }
  )

  it.each([
    { allowed: true, cached: undefined },
    { allowed: false, cached: undefined },
    { allowed: true, cached: false },
    { allowed: false, cached: true }
  ])(
    'preserves a delayed no-cache permission reply of $allowed with cached $cached',
    async ({ allowed, cached }) => {
      const view = setup()
      if (cached != null)
        view.client.cache.writeQuery({
          query: GET_JOURNEY_PUBLISH_PERMISSION,
          variables: { id: 'heading' },
          data: { journeyPublishPermission: cached }
        })
      const permission = view.client.query({
        query: GET_JOURNEY_PUBLISH_PERMISSION,
        variables: { id: 'heading' },
        fetchPolicy: 'no-cache'
      })
      view.replace()
      view.respond({ data: { journeyPublishPermission: allowed } })
      expect((await permission).data).toEqual({
        journeyPublishPermission: allowed
      })
    }
  )

  it('removes an in-flight optimistic draft and prevents its late response overwriting the applied snapshot', async () => {
    const view = setup()
    const settled = vi.fn()
    view.snapshots.onSettled('journey', settled)
    const otherJourneySettled = vi.fn()
    view.snapshots.onSettled('other-journey', otherJourneySettled)
    const save = view.client.mutate({
      mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
      variables: { id: 'heading', content: 'Draft' },
      optimisticResponse: { typographyBlockUpdate: block('Draft') }
    })
    expect(view.read()).toMatchObject({ block: { content: 'Draft' } })
    view.replace()
    await save
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    view.respond({ data: { typographyBlockUpdate: block('Stale') } })
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    expect(settled).toHaveBeenCalledOnce()
    expect(otherJourneySettled).not.toHaveBeenCalled()
  })

  it('discards a queued draft without dispatching it', async () => {
    vi.useFakeTimers()
    const view = setup(true)
    const save = view.client.mutate({
      mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
      variables: { id: 'heading', content: 'Draft' },
      context: { debounceKey: 'TypographyBlock:heading' },
      optimisticResponse: { typographyBlockUpdate: block('Draft') }
    })
    view.replace()
    await save
    await vi.advanceTimersByTimeAsync(1000)
    expect(view.transport).not.toHaveBeenCalled()
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
  })

  it('replaces an older cache-writing query with the applied snapshot', async () => {
    const view = setup()
    const read = view.client.query({
      query: QUERY,
      variables: { id: 'heading' },
      fetchPolicy: 'network-only'
    })
    view.replace()
    expect((await read).data).toMatchObject({ block: { content: 'Agent' } })
    view.respond({ data: { block: block('Old query') } })
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
  })

  it('lets a content query for another journey finish', async () => {
    const view = setup()
    const otherBlock = { ...block('Other journey'), id: 'other-heading' }
    const read = view.client.query({
      query: QUERY,
      variables: { id: 'other-heading' },
      fetchPolicy: 'network-only'
    })
    view.replace()
    view.respond({ data: { block: otherBlock } })
    expect((await read).data).toEqual({ block: otherBlock })
    expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
  })

  it.each(['Other journey', 'heading'])(
    'lets a draft mutation for another journey finish with content %s',
    async (content) => {
      const view = setup()
      const settled = vi.fn()
      view.snapshots.onSettled('journey', settled)
      const otherBlock = { ...block(content), id: 'other-heading' }
      const save = view.client.mutate({
        mutation: TYPOGRAPHY_BLOCK_UPDATE_CONTENT,
        variables: { id: otherBlock.id, content: otherBlock.content }
      })
      view.replace()
      view.respond({ data: { typographyBlockUpdate: otherBlock } })
      expect((await save).data).toEqual({ typographyBlockUpdate: otherBlock })
      expect(settled).not.toHaveBeenCalled()
      expect(view.read()).toMatchObject({ block: { content: 'Agent' } })
    }
  )

  it('preserves a non-content mutation even when its journey matches', async () => {
    const view = setup()
    const save = view.client.mutate({
      mutation: JOURNEY_NOTIFICATION_UPDATE,
      variables: {
        input: { journeyId: 'heading', visitorInteractionEmail: true }
      }
    })
    view.replace()
    const data = {
      journeyNotificationUpdate: {
        __typename: 'JourneyNotification',
        id: 'notification',
        journeyId: 'heading',
        userId: 'user',
        userTeamId: null,
        userJourneyId: null,
        visitorInteractionEmail: true
      }
    }
    view.respond({ data })
    expect((await save).data).toEqual(data)
  })

  it('leaves matching subscriptions open across replacement', async () => {
    const view = setup()
    const next = vi.fn()
    const complete = vi.fn()
    const subscription = view.client
      .subscribe({
        query: ADMIN_JOURNEY_UPDATE_SUBSCRIPTION,
        variables: { journeyId: 'heading' },
        fetchPolicy: 'no-cache'
      })
      .subscribe({ next, complete })
    view.replace()
    expect(complete).not.toHaveBeenCalled()
    const data = {
      adminJourneyUpdate: {
        revision: '3',
        currentRevision: '3',
        focusStepId: null,
        agentActive: false
      }
    }
    view.respond({ data })
    expect(next).toHaveBeenCalledWith({ data })
    subscription.unsubscribe()
  })
})
