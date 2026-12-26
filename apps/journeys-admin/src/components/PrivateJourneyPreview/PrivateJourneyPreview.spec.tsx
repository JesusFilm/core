import { InMemoryCache } from '@apollo/client'
import { MockLink } from '@apollo/client/testing'
import { MockedProvider } from '@apollo/client/testing/react'
import { sendGTMEvent } from '@next/third-parties/google'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GraphQLError } from 'graphql'
import { type ResourceLanguage, createInstance } from 'i18next'
import type { GetServerSidePropsContext } from 'next'
import initHeadManager from 'next/dist/client/head-manager'
import { HeadManagerContext } from 'next/dist/shared/lib/head-manager-context.shared-runtime'
import { serverSideTranslations } from 'next-i18next/pages/serverSideTranslations'
import { SnackbarProvider } from 'notistack'
// eslint-disable-next-line no-restricted-imports
import { I18nextProvider } from 'react-i18next'

import { blockHistoryVar, treeBlocksVar } from '@core/journeys/ui/block'
import {
  showHeaderFooterVar,
  showNavigationVar
} from '@core/journeys/ui/block/block'
import type { JourneyFields } from '@core/journeys/ui/JourneyProvider/__generated__/JourneyFields'
import { journey as fixture } from '@core/journeys/ui/JourneyProvider/JourneyProvider.mock'

import PreviewPage, {
  getServerSideProps
} from '../../../pages/journeys/[journeyId]/preview'
import { JourneyMenuButtonIcon } from '../../../__generated__/globalTypes'
import { AuthContext, User } from '../../libs/auth/authContext'

import {
  GET_PRIVATE_JOURNEY_PREVIEW,
  PrivateJourneyPreview
} from './PrivateJourneyPreview'

const { router, plausible } = vi.hoisted(() => ({
  router: {
    query: {},
    pathname: '/journeys/[journeyId]/preview',
    replace: vi.fn(),
    push: vi.fn(),
    back: vi.fn()
  },
  plausible: vi.fn()
}))
vi.mock('next/router', () => ({ useRouter: () => router }))
vi.mock('next-plausible', () => ({ usePlausible: () => plausible }))
vi.mock('@next/third-parties/google', () => ({ sendGTMEvent: vi.fn() }))
vi.mock('next-i18next/pages/serverSideTranslations')
vi.mock('../../libs/apolloClient', () => ({
  createApolloClient: () => ({ query: vi.fn().mockResolvedValue({}) })
}))
vi.mock('../../libs/auth/getAuthTokens', () => ({
  getAuthTokens: vi.fn().mockResolvedValue({}),
  toUser: () => user
}))
const user = { id: 'alice', isAnonymous: false } as User
const blocks = [
  {
    __typename: 'StepBlock',
    id: 'start',
    parentBlockId: null,
    parentOrder: 0,
    nextBlockId: 'default',
    locked: false
  },
  {
    __typename: 'CardBlock',
    id: 'start-card',
    parentBlockId: 'start',
    parentOrder: 0
  },
  {
    __typename: 'RadioOptionBlock',
    id: 'answer',
    parentBlockId: 'question',
    parentOrder: 0,
    label: 'Answer branch',
    submitEnabled: false,
    action: { __typename: 'NavigateToBlockAction', blockId: 'answer-step' }
  },
  {
    __typename: 'RadioQuestionBlock',
    id: 'question',
    parentBlockId: 'start-card',
    parentOrder: 0,
    gridView: false
  },
  {
    __typename: 'ButtonBlock',
    id: 'external',
    parentBlockId: 'start-card',
    parentOrder: 1,
    label: 'External link',
    submitEnabled: false,
    action: {
      __typename: 'LinkAction',
      url: 'https://example.com',
      target: '_blank'
    }
  },
  {
    __typename: 'TextResponseBlock',
    id: 'email',
    parentBlockId: 'start-card',
    parentOrder: 2,
    label: 'Contact email',
    type: 'email',
    required: false,
    routeId: 'protected-route',
    integrationId: 'protected-integration'
  },
  {
    __typename: 'ButtonBlock',
    id: 'submit',
    parentBlockId: 'start-card',
    parentOrder: 3,
    label: 'Submit preview form',
    submitEnabled: true,
    action: null
  },
  ...['default', 'answer-step'].flatMap((id, index) => [
    {
      __typename: 'StepBlock',
      id,
      parentBlockId: null,
      parentOrder: index + 1,
      nextBlockId: null,
      locked: false
    },
    {
      __typename: 'CardBlock',
      id: `${id}-card`,
      parentBlockId: id,
      parentOrder: 0
    },
    {
      __typename: 'TypographyBlock',
      id: `${id}-text`,
      parentBlockId: `${id}-card`,
      parentOrder: 0,
      content: `${id} saved content`,
      variant: 'h1'
    }
  ])
] as JourneyFields['blocks']
const journey = { ...fixture, blocks }

describe('private saved playback', () => {
  beforeAll(async () => {
    // Resolve real playback chunks before timing user interactions and fades.
    await Promise.all([
      import(/* webpackChunkName: "Button" */ '@core/journeys/ui/Button'),
      import(/* webpackChunkName: "Card" */ '@core/journeys/ui/Card'),
      import(
        /* webpackChunkName: "RadioQuestion" */ '@core/journeys/ui/RadioQuestion'
      ),
      import(
        /* webpackChunkName: "RadioOption" */ '@core/journeys/ui/RadioOption'
      ),
      import(/* webpackChunkName: "Step" */ '@core/journeys/ui/Step'),
      import(
        /* webpackChunkName: "TextResponse" */ '@core/journeys/ui/TextResponse'
      ),
      import(
        /* webpackChunkName: "Typography" */ '@core/journeys/ui/Typography'
      )
    ])
  })

  beforeEach(() => {
    vi.clearAllMocks()
    blockHistoryVar([])
    treeBlocksVar([])
    showHeaderFooterVar(true)
    showNavigationVar(true)
    router.query = {}
  })

  function preview(
    website = false,
    content = <PrivateJourneyPreview journeyId={fixture.id} />,
    journeyOverrides: Partial<JourneyFields> = {}
  ) {
    const link = new MockLink([
      {
        request: {
          query: GET_PRIVATE_JOURNEY_PREVIEW,
          variables: { id: fixture.id }
        },
        result: {
          data: { journey: { ...journey, website, ...journeyOverrides } }
        }
      }
    ])
    const requests = vi.spyOn(link, 'request')
    const view = render(
      <MockedProvider link={link}>
        <AuthContext.Provider value={{ user }}>
          <SnackbarProvider>{content}</SnackbarProvider>
        </AuthContext.Provider>
      </MockedProvider>
    )
    return { ...view, requests }
  }

  it('localizes the preview document title and navigation with server-loaded namespaces', async () => {
    const translations: ResourceLanguage = {
      'apps-journeys-admin': { 'Private preview': 'Aperçu privé' },
      'apps-journeys': { Next: 'Suivant', Previous: 'Précédent' },
      'libs-journeys-ui': {}
    }
    vi.mocked(serverSideTranslations).mockImplementationOnce(
      async (locale, namespaces) => {
        if (!Array.isArray(namespaces)) throw new Error('Expected namespaces')
        return {
          _nextI18Next: {
            initialLocale: locale,
            initialI18nStore: {
              [locale]: Object.fromEntries(
                namespaces.map((namespace) => [
                  namespace,
                  translations[namespace]
                ])
              )
            },
            ns: namespaces,
            userConfig: null
          }
        }
      }
    )
    const result = await getServerSideProps({
      locale: 'fr',
      params: { journeyId: fixture.id },
      query: {},
      res: { setHeader: vi.fn() }
    } as unknown as GetServerSidePropsContext)
    if (!('props' in result) || result.props == null)
      throw new Error('Expected preview page props')
    const i18n = createInstance()
    await i18n.init({
      lng: 'fr',
      fallbackLng: false,
      resources: result.props._nextI18Next?.initialI18nStore
    })
    preview(
      false,
      <I18nextProvider i18n={i18n}>
        <HeadManagerContext.Provider value={initHeadManager()}>
          <PreviewPage journeyId={fixture.id} />
        </HeadManagerContext.Provider>
      </I18nextProvider>
    )
    await waitFor(() => expect(document.title).toBe('Aperçu privé'))
    fireEvent.click(await screen.findByRole('button', { name: 'Suivant' }))
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'default saved content' })
      ).toBeVisible()
    )
    fireEvent.mouseOver(
      screen.getByTestId('ConductorNavigationContainerPrevious')
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Précédent' }))
    await screen.findByRole('button', { name: 'Answer branch' })
    expect(serverSideTranslations).toHaveBeenCalledWith(
      'fr',
      expect.arrayContaining(['apps-journeys']),
      expect.objectContaining({ ns: expect.arrayContaining(['apps-journeys']) })
    )
  })

  it('follows answer and default branches without visitor, analytics or external actions', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { requests } = preview()
    fireEvent.click(
      await screen.findByRole('button', { name: 'External link' })
    )
    expect(open).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Contact email' }), {
      target: { value: 'synthetic@example.com' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Submit preview form' }))
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Contact email' })
      ).toHaveValue('synthetic@example.com')
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Answer branch' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'answer-step saved content' })
      ).toBeVisible()
    )
    // Exercise the normal idle fade, then reveal controls as a pointer user does.
    await waitFor(
      () =>
        expect(
          screen.queryByRole('button', { name: 'Previous' })
        ).not.toBeInTheDocument(),
      { timeout: 6000 }
    )
    fireEvent.mouseOver(
      screen.getByTestId('ConductorNavigationContainerPrevious')
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Previous' }))
    await screen.findByRole('button', { name: 'Answer branch' })
    fireEvent.mouseOver(screen.getByTestId('ConductorNavigationContainerNext'))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'default saved content' })
      ).toBeVisible()
    )
    expect(plausible).not.toHaveBeenCalled()
    expect(sendGTMEvent).not.toHaveBeenCalled()
    expect(
      requests.mock.calls.map(([operation]) => operation.operationName)
    ).toEqual(['GetPrivateJourneyPreview'])
    expect(screen.getByRole('link', { name: 'Open in Admin' })).toHaveAttribute(
      'href',
      `/journeys/${fixture.id}`
    )
    open.mockRestore()
  }, 15000)

  it('routes website cards inside private Admin playback', async () => {
    preview(true)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Answer branch' })
    )
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/journeys/[journeyId]/preview',
          query: { stepId: 'answer-step' }
        }),
        undefined,
        { shallow: true }
      )
    )
    expect(plausible).not.toHaveBeenCalled()
  })

  it.each([
    { key: 'Enter', activationKey: '{Enter}' },
    { key: 'Space', activationKey: ' ' }
  ])(
    'navigates Home and toggles the website menu from a later Step using Tab and $key',
    async ({ activationKey }) => {
      const keyboard = userEvent.setup()
      router.query = { stepId: 'default' }
      const i18n = createInstance()
      await i18n.init({
        lng: 'fr',
        fallbackLng: false,
        resources: {
          fr: {
            'libs-journeys-ui': {
              Home: 'Accueil',
              'Open menu': 'Ouvrir le menu',
              'Close menu': 'Fermer le menu'
            }
          }
        }
      })
      const { requests } = preview(
        true,
        <I18nextProvider i18n={i18n}>
          <PrivateJourneyPreview journeyId={fixture.id} />
        </I18nextProvider>,
        {
          menuButtonIcon: JourneyMenuButtonIcon.menu1,
          menuStepBlock: {
            __typename: 'StepBlock',
            id: 'answer-step',
            parentBlockId: null,
            parentOrder: 2,
            locked: true,
            nextBlockId: null,
            slug: 'menu'
          },
          logoImageBlock: {
            __typename: 'ImageBlock',
            id: 'logo',
            parentBlockId: null,
            parentOrder: null,
            src: 'https://example.com/logo.png',
            alt: 'Journey logo',
            width: 44,
            height: 44,
            blurhash: '',
            scale: 100,
            focalTop: 50,
            focalLeft: 50,
            customizable: false
          }
        }
      )
      await screen.findByRole('heading', { name: 'default saved content' })
      await keyboard.tab()
      expect(screen.getByRole('link', { name: 'Open in Admin' })).toHaveFocus()
      await keyboard.tab()
      expect(screen.getByRole('button', { name: 'Accueil' })).toHaveFocus()
      await keyboard.tab()
      const openMenu = screen.getByRole('button', { name: 'Ouvrir le menu' })
      expect(openMenu).toHaveFocus()
      expect(openMenu).toHaveAttribute('aria-expanded', 'false')
      await keyboard.keyboard(activationKey)
      await screen.findByRole('heading', { name: 'answer-step saved content' })
      const closeMenu = screen.getByRole('button', { name: 'Fermer le menu' })
      expect(closeMenu).toHaveFocus()
      expect(closeMenu).toHaveAttribute('aria-expanded', 'true')
      await keyboard.keyboard(activationKey)
      await screen.findByRole('heading', { name: 'default saved content' })
      expect(screen.getByRole('button', { name: 'Ouvrir le menu' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await keyboard.tab({ shift: true })
      expect(screen.getByRole('button', { name: 'Accueil' })).toHaveFocus()
      await keyboard.keyboard(activationKey)
      await screen.findByRole('button', { name: 'Answer branch' })
      expect(
        screen.queryByRole('heading', { name: 'default saved content' })
      ).not.toBeInTheDocument()
      expect(router.push).not.toHaveBeenCalled()
      expect(router.back).not.toHaveBeenCalled()
      expect(router.replace).not.toHaveBeenCalled()
      expect(plausible).not.toHaveBeenCalled()
      expect(sendGTMEvent).not.toHaveBeenCalled()
      expect(
        requests.mock.calls.map(([operation]) => operation.operationName)
      ).toEqual(['GetPrivateJourneyPreview'])
    }
  )

  it('denies a warmed Apollo result when the current network read is rejected', async () => {
    const cache = new InMemoryCache()
    cache.writeQuery({
      query: GET_PRIVATE_JOURNEY_PREVIEW,
      variables: { id: fixture.id },
      data: { journey: { ...journey, title: 'private-cache-sentinel' } }
    })
    render(
      <MockedProvider
        cache={cache}
        mocks={[
          {
            request: {
              query: GET_PRIVATE_JOURNEY_PREVIEW,
              variables: { id: fixture.id }
            },
            result: { errors: [new GraphQLError('denied')] }
          }
        ]}
      >
        <AuthContext.Provider value={{ user }}>
          <PrivateJourneyPreview journeyId={fixture.id} />
        </AuthContext.Provider>
      </MockedProvider>
    )
    expect(screen.queryByText('private-cache-sentinel')).not.toBeInTheDocument()
    await screen.findByText(/Preview unavailable/)
    expect(screen.queryByTestId('Conductor')).not.toBeInTheDocument()
  })

  it('gives a signed-out user no saved playback', () => {
    render(
      <MockedProvider>
        <AuthContext.Provider value={{ user: null }}>
          <PrivateJourneyPreview journeyId={fixture.id} />
        </AuthContext.Provider>
      </MockedProvider>
    )
    expect(screen.getByText(/Preview unavailable/)).toBeInTheDocument()
    expect(screen.queryByTestId('Conductor')).not.toBeInTheDocument()
  })
})
