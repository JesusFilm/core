import createCache from '@emotion/cache'
import { CacheProvider } from '@emotion/react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import mediaQuery from 'css-mediaquery'
import router from 'next-router-mock'
import { SnackbarProvider } from 'notistack'
import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'

import { FlagsProvider } from '@core/shared/ui/FlagsProvider'

import createMatchMedia from '../../../test/createMatchMedia'
import type { AgentConnection } from '../../libs/agentConnections'
import { McpOnboardingProvider } from '../McpOnboarding'
import { MainPanelHeader } from '../PageWrapper/MainPanelHeader/MainPanelHeader'
import { ThemeProvider } from '../ThemeProvider'

import { AgentSetup } from './AgentSetup'
import { ConnectedAgents } from './ConnectedAgents'
import { formatConnectionExpiry } from './formatConnectionExpiry'

const authStateReady = vi.hoisted(() =>
  vi.fn(async (): Promise<void> => undefined)
)
const session = vi.hoisted(
  (): { ownerId: string | undefined; firebaseId: string | undefined } => ({
    ownerId: 'alice',
    firebaseId: 'alice'
  })
)
vi.mock('../../libs/auth', () => ({
  useAuth: () => ({ user: session.ownerId ? { id: session.ownerId } : null })
}))
vi.mock('../../libs/auth/firebase', () => ({
  getFirebaseAuth: () => ({
    authStateReady,
    currentUser: {
      get uid() {
        return session.firebaseId
      },
      getIdToken: async () => 'session-token'
    }
  })
}))
const connection: AgentConnection = {
  id: 'connection-a',
  clientId: 'client-a',
  version: 7,
  mode: 'view',
  status: 'active',
  expiresAt: '2027-11-16T10:00:00.000Z',
  journeys: [
    { id: 'a', title: 'Selected A' },
    { id: 'b', title: null }
  ]
}

async function openEdit(id: string) {
  fireEvent.click(
    await screen.findByRole('button', {
      name: `Edit connection ${id}`,
      hidden: true
    })
  )
  return screen.getByRole('dialog')
}

function selectEditOption(field: 'Access' | 'Renew for', value: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: field }))
  fireEvent.click(screen.getByRole('option', { name: value }))
}

function saveButton() {
  return within(screen.getByRole('dialog')).getByRole('button', {
    name: 'Save'
  })
}

function reviewNotice() {
  return screen.queryByText(
    /Review the access changes and save to approve them/
  )
}

async function findReviewedSave() {
  await screen.findByText(/Review the access changes and save to approve them/)
  return saveButton()
}

async function chooseEditAction(
  action: 'Rename' | 'Reset name' | 'Change access' | 'Renew',
  id: string
) {
  await openEdit(id)
  if (action === 'Renew') selectEditOption('Renew for', 'One week')
  if (action === 'Reset name') {
    fireEvent.change(screen.getByRole('textbox', { name: 'Connection name' }), {
      target: { value: '' }
    })
    fireEvent.click(saveButton())
  }
}

function closeEdit() {
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })
  )
}

describe('connection naming', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each([
    ['active', 'Expires at', 'Active'],
    ['expired', 'Expired at', 'Expired']
  ] as const)(
    'labels the expiry for an %s connection without changing its status or date',
    async (status, prefix, statusLabel) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json({
            csrf: 'csrf',
            connections: [{ ...connection, status }],
            nextCursor: null
          })
        )
      )
      render(<ConnectedAgents issuer="https://auth.example" />)

      const expiry = await screen.findByText(
        `${prefix} ${formatConnectionExpiry(connection.expiresAt)}`
      )
      expect(expiry.tagName).toBe('TIME')
      expect(expiry).toHaveAttribute('dateTime', connection.expiresAt)
      expect(screen.getByText(statusLabel)).toBeVisible()
      expect(
        screen.queryByText(
          `${status === 'expired' ? 'Expires at' : 'Expired at'} ${formatConnectionExpiry(connection.expiresAt)}`
        )
      ).not.toBeInTheDocument()
    }
  )

  it('saves a new name, expiry and access from one form with a fresh access review after renewal', async () => {
    const row: AgentConnection = {
      ...connection,
      policy: 'eligible-journeys',
      policyVersion: 1,
      journeys: []
    }
    const changes: Array<[string, Record<string, unknown>]> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const path = url.replace('/api/agent-oauth/connections', '')
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        if (!path)
          return Response.json({
            csrf: 'csrf',
            connections: [row],
            nextCursor: null
          })
        if (path === '/completion') return Response.json({ connectionIds: [] })
        changes.push([path, body])
        if (path.endsWith('/review')) {
          return Response.json({
            version: 7,
            reviewToken: 'renew-review',
            previousExpiresAt: row.expiresAt,
            previewExpiresAt: '2028-01-01T10:00:00Z'
          })
        }
        if (path.endsWith('/access-review')) {
          return Response.json({
            version: row.version,
            reviewToken: 'access-' + row.version,
            mode: 'edit',
            journeys: []
          })
        }
        if (path.endsWith('/name')) {
          row.displayName = String(body.name)
          return Response.json({ id: row.id, displayName: row.displayName })
        }
        if (path.endsWith('/approve')) {
          row.version = 8
          row.expiresAt = '2028-01-01T10:00:01Z'
          return Response.json({
            version: row.version,
            expiresAt: row.expiresAt
          })
        }
        row.version = 9
        row.mode = 'edit'
        return Response.json({ version: row.version, status: 'complete' })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await openEdit(row.id)
    fireEvent.change(screen.getByRole('textbox', { name: 'Connection name' }), {
      target: { value: 'Editing agent' }
    })
    selectEditOption('Access', 'View and edit')
    selectEditOption('Renew for', 'One year')
    fireEvent.click(saveButton())
    const confirm = await findReviewedSave()
    expect(changes.map(([path]) => path)).toEqual([
      '/connection-a/review',
      '/connection-a/access-review'
    ])
    fireEvent.click(confirm)
    expect(
      await screen.findByRole('heading', { name: 'Editing agent' })
    ).toBeVisible()
    expect(screen.getByText('View and edit')).toBeVisible()
    expect(
      changes.slice(2).map(([path, body]) => [path, body.expectedVersion])
    ).toEqual([
      ['/connection-a/name', 7],
      ['/connection-a/approve', 7],
      ['/connection-a/access-review', 8],
      ['/connection-a/access-approve', 8]
    ])
  })

  it.each(['edit', 'view'] as const)(
    'saves a reduction from existing %s access when journey discovery fails',
    async (mode) => {
      const row = { ...connection, mode, journeys: [...connection.journeys] }
      const review = vi.fn()
      const approve = vi.fn()
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init: RequestInit) => {
          const path = url.replace('/api/agent-oauth/connections', '')
          const body = JSON.parse(init.body as string) as Record<
            string,
            unknown
          >
          switch (path) {
            case '':
              return Response.json({
                csrf: 'csrf',
                connections: [row],
                nextCursor: null
              })
            case '/completion':
              return Response.json({ connectionIds: [] })
            case '/connection-a/access-options':
              return Response.json({}, { status: 503 })
            case '/connection-a/access-review':
              review(body)
              return Response.json({
                reviewToken: 'access-review',
                version: 7,
                mode: 'view',
                journeys: [connection.journeys[0]]
              })
            case '/connection-a/access-approve':
              approve(body)
              row.mode = 'view'
              row.version = 8
              row.journeys = [connection.journeys[0]]
              return Response.json({ version: 8, status: 'active' })
            default:
              throw new Error(`Unexpected connection request: ${path}`)
          }
        })
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      await openEdit(row.id)
      await screen.findByText(/Journey options are unavailable/)
      const existingJourney = screen.getByRole('checkbox', {
        name: 'Journey b is not currently accessible.'
      })
      expect(existingJourney).toBeEnabled()

      if (mode === 'edit') {
        selectEditOption('Access', 'View only')
      } else {
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Access' }))
        expect(
          screen.getByRole('option', { name: 'View and edit drafts' })
        ).toHaveAttribute('aria-disabled', 'true')
        fireEvent.click(screen.getByRole('option', { name: 'View only' }))
      }
      fireEvent.click(existingJourney)
      fireEvent.click(saveButton())
      const confirm = await findReviewedSave()
      expect(review).toHaveBeenCalledWith({
        csrf: 'csrf',
        clientId: row.clientId,
        expectedVersion: 7,
        mode: 'view',
        journeyIds: ['a']
      })
      fireEvent.click(confirm)
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      expect(approve).toHaveBeenCalledWith({
        csrf: 'csrf',
        clientId: row.clientId,
        expectedVersion: 7,
        reviewToken: 'access-review'
      })
    }
  )

  it('saves a fixed-access reduction before offering renewal when the current access cannot renew', async () => {
    const row = { ...connection, journeys: [...connection.journeys] }
    const requests: Array<[string, Record<string, unknown>]> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const path = url.replace('/api/agent-oauth/connections', '')
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        switch (path) {
          case '':
            return Response.json({
              csrf: 'csrf',
              connections: [row],
              nextCursor: null
            })
          case '/completion':
            return Response.json({ connectionIds: [] })
          case '/connection-a/access-options':
            return Response.json({ journeys: [connection.journeys[0]] })
          case '/connection-a/review':
            requests.push([path, body])
            if (row.version === 7) return Response.json({}, { status: 403 })
            return Response.json({
              reviewToken: 'renew-review',
              version: row.version,
              previousExpiresAt: row.expiresAt,
              previewExpiresAt: '2028-01-01'
            })
          case '/connection-a/access-review':
            requests.push([path, body])
            return Response.json({
              reviewToken: 'access-review',
              version: row.version,
              mode: 'view',
              journeys: [{ id: 'a', title: null }]
            })
          case '/connection-a/access-approve':
            requests.push([path, body])
            row.version = 8
            row.status = 'pending'
            return Response.json({ version: row.version, status: row.status })
          case '/connection-a/approve':
            requests.push([path, body])
            row.version = 9
            row.expiresAt = '2028-01-01'
            return Response.json({
              version: row.version,
              expiresAt: row.expiresAt
            })
          default:
            throw new Error(`Unexpected connection request: ${path}`)
        }
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await openEdit(row.id)
    const inaccessible = screen.getByRole('checkbox', {
      name: 'Journey b is not currently accessible.'
    })
    await waitFor(() => expect(inaccessible).toBeEnabled())
    fireEvent.click(inaccessible)
    selectEditOption('Renew for', 'One week')
    fireEvent.click(saveButton())
    expect(
      await screen.findByText(
        'Save the access changes first. Once the change is complete, reopen Edit to renew.'
      )
    ).toBeVisible()
    expect(requests.map(([path]) => path)).toEqual([
      '/connection-a/review',
      '/connection-a/access-review'
    ])
    expect(requests[1][1]).toMatchObject({
      journeyIds: ['a'],
      expectedVersion: 7
    })
    fireEvent.click(saveButton())
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      await screen.findByRole('button', {
        name: 'Edit connection connection-a'
      })
    ).toBeDisabled()
    expect(requests[2]).toEqual([
      '/connection-a/access-approve',
      expect.objectContaining({
        expectedVersion: 7,
        reviewToken: 'access-review'
      })
    ])
    expect(requests).toHaveLength(3)

    row.status = 'active'
    row.journeys = [connection.journeys[0]]
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    const edit = screen.getByRole('button', {
      name: 'Edit connection connection-a'
    })
    await waitFor(() => expect(edit).toBeEnabled())
    await openEdit(row.id)
    selectEditOption('Renew for', 'One week')
    fireEvent.click(saveButton())
    fireEvent.click(await findReviewedSave())
    await screen.findByText(
      `Expires at ${formatConnectionExpiry('2028-01-01')}`
    )
    expect(requests.slice(3)).toEqual([
      ['/connection-a/review', expect.objectContaining({ expectedVersion: 8 })],
      [
        '/connection-a/approve',
        expect.objectContaining({
          expectedVersion: 8,
          reviewToken: 'renew-review'
        })
      ]
    ])
  })

  function serveNames({
    delay,
    fail = false
  }: { delay?: Promise<Response>; fail?: boolean } = {}) {
    const rows = [
      {
        ...connection,
        clientName: 'Codex',
        displayName: null as string | null
      },
      {
        ...connection,
        id: 'second-connection',
        clientName: 'Codex',
        displayName: null as string | null
      }
    ]
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        requests.push({ url, body })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        if (url.endsWith('/name')) {
          if (delay) return delay
          if (fail) return new Response('{}', { status: 409 })
          const row = rows.find(({ id }) => url.includes(`/${id}/`))!
          row.displayName =
            body.operation === 'reset' ? null : String(body.name)
          return Response.json({ id: row.id, displayName: row.displayName })
        }
        return Response.json({
          csrf: 'csrf',
          connections: session.ownerId === 'alice' ? rows : [],
          nextCursor: null
        })
      })
    )
    return { rows, requests }
  }

  async function rename(id: string, name: string) {
    await chooseEditAction('Rename', id)
    fireEvent.change(screen.getByRole('textbox', { name: 'Connection name' }), {
      target: { value: name }
    })
    fireEvent.click(saveButton())
  }

  it('offers Edit immediately before Disconnect and puts connection changes in a single form', async () => {
    serveNames()
    render(<ConnectedAgents issuer="https://auth.example" />)
    const edit = await screen.findByRole('button', {
      name: 'Edit connection connection-a'
    })
    expect(edit.nextElementSibling).toBe(
      screen.getByRole('button', { name: 'Disconnect connection connection-a' })
    )
    const dialog = await openEdit(connection.id)
    expect(
      within(dialog).getByRole('textbox', { name: 'Connection name' })
    ).toHaveValue('Codex')
    expect(
      within(dialog).getByRole('combobox', { name: 'Access' })
    ).toBeVisible()
    expect(
      within(dialog).getByRole('combobox', { name: 'Renew for' })
    ).toBeVisible()
    expect(saveButton()).toBeDisabled()
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Cancel', 'Save'])
  })

  it('uses the registered name or a short connection ID and keeps full IDs in details', async () => {
    const { rows } = serveNames()
    rows[0].clientName = '<b>Codex</b>'
    Object.assign(rows[1], {
      clientName: null,
      id: '12345678-abcd-1234-5678-123456789012'
    })
    render(<ConnectedAgents issuer="https://auth.example" />)
    const title = await screen.findByRole('heading', { name: '<b>Codex</b>' })
    expect(title.querySelector('b')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Agent connection 12345678' })
    ).toBeVisible()
    for (const button of screen.getAllByRole('button', {
      name: 'Connection details'
    }))
      fireEvent.click(button)
    expect(
      screen.getByText('Connection: 12345678-abcd-1234-5678-123456789012')
    ).toBeVisible()
    expect(screen.getAllByText('Client: client-a')).toHaveLength(2)
  })

  it('persists different labels for one client through refresh and reopening, then resets one to its default', async () => {
    const { requests } = serveNames()
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await rename(connection.id, '  Codex on Mac  ')
    await screen.findByRole('heading', { name: 'Codex on Mac' })
    await rename('second-connection', 'Codex on PC')
    await screen.findByRole('heading', { name: 'Codex on PC' })
    expect(
      requests.find(({ url }) => url.endsWith('/connection-a/name'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      operation: 'rename',
      name: 'Codex on Mac'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(screen.getByRole('heading', { name: 'Codex on Mac' })).toBeVisible()
    view.unmount()
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', { name: 'Codex on PC' })
    await chooseEditAction('Reset name', 'connection-a')
    expect(await screen.findByRole('heading', { name: 'Codex' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Codex on PC' })).toBeVisible()
    expect(
      requests.find(({ body }) => body.operation === 'reset')?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      operation: 'reset'
    })
    const dialog = await openEdit(connection.id)
    expect(
      within(dialog).getByRole('textbox', { name: 'Connection name' })
    ).toHaveValue('Codex')
    expect(saveButton()).toBeDisabled()
  })

  it('blocks blank and control input, allows cancel and renders owner text literally', async () => {
    const { requests } = serveNames()
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Rename', 'connection-a')
    const input = screen.getByRole('textbox', { name: 'Connection name' })
    expect(input).toHaveAttribute('maxLength', '120')
    const save = saveButton()
    for (const value of ['   ', 'a\u0000b', 'a'.repeat(121)]) {
      fireEvent.change(input, { target: { value } })
      expect(save).toBeDisabled()
    }
    expect(requests.some(({ url }) => url.endsWith('/name'))).toBe(false)
    closeEdit()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    await rename(connection.id, '<img src=x onerror=alert(1)>')
    const title = await screen.findByRole('heading', {
      name: '<img src=x onerror=alert(1)>'
    })
    expect(title.querySelector('img')).toBeNull()
  })

  it('keeps the edit dialog and disables repeat actions while Save is pending', async () => {
    let finish!: (response: Response) => void
    const delay = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const { requests } = serveNames({ delay })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await rename(connection.id, 'Mac')
    await waitFor(() =>
      expect(requests.some(({ url }) => url.endsWith('/name'))).toBe(true)
    )
    const dialog = screen.getByRole('dialog')
    expect(saveButton()).toBeDisabled()
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toBeDisabled()
    closeEdit()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    const dialogContainer = dialog.closest('.MuiDialog-container')!
    fireEvent.mouseDown(dialogContainer)
    fireEvent.click(dialogContainer)
    expect(dialog).toBeVisible()
    for (const action of ['Edit connection', 'Disconnect connection']) {
      expect(
        screen.getByLabelText(`${action} connection-a`, { selector: 'button' })
      ).toBeDisabled()
      expect(
        screen.getByLabelText(`${action} second-connection`, {
          selector: 'button'
        })
      ).toBeEnabled()
    }
    await act(async () =>
      finish(Response.json({ id: connection.id, displayName: 'Mac' }))
    )
    await screen.findByRole('heading', { name: 'Mac' })
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-a' })
    ).toBeEnabled()
  })

  it('keeps the current name and entered value on failure and lets the owner retry', async () => {
    serveNames({ fail: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await rename(connection.id, 'Mac')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save connection changes.'
    )
    expect(
      screen.getByRole('textbox', { name: 'Connection name' })
    ).toHaveValue('Mac')
    expect(saveButton()).toBeEnabled()
    expect(
      screen.getByRole('dialog', { name: 'Edit connection Codex' })
    ).toBeVisible()
    closeEdit()
    const card = screen
      .getByRole('button', { name: 'Edit connection connection-a' })
      .closest<HTMLElement>('.MuiCard-root')!
    expect(within(card).getByRole('heading', { name: 'Codex' })).toBeVisible()
  })

  it('discards a naming response after the owner changes', async () => {
    let finish!: (response: Response) => void
    const delay = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const { requests } = serveNames({ delay })
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await rename(connection.id, 'Mac')
    await waitFor(() =>
      expect(requests.some(({ url }) => url.endsWith('/name'))).toBe(true)
    )
    session.ownerId = 'bob'
    session.firebaseId = 'bob'
    view.rerender(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByText('You have no connected agents.')
    await act(async () =>
      finish(Response.json({ id: connection.id, displayName: 'Mac' }))
    )
    expect(
      screen.queryByRole('heading', { name: 'Mac' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps a confirmed name when an older refresh response arrives afterwards', async () => {
    let finishName!: (response: Response) => void
    let finishList!: (response: Response) => void
    let lists = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/name'))
          return new Promise<Response>((resolve) => {
            finishName = resolve
          })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        if (url.endsWith('/access-options'))
          return Response.json({ journeys: connection.journeys })
        lists++
        if (lists === 2)
          return new Promise<Response>((resolve) => {
            finishList = resolve
          })
        return Response.json({
          csrf: 'csrf',
          connections: [{ ...connection, clientName: 'Codex' }],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const refresh = await screen.findByRole('button', {
      name: 'Refresh connections'
    })
    await rename(connection.id, 'Mac')
    await waitFor(() => expect(finishName).toBeDefined())
    fireEvent.click(refresh)
    await waitFor(() => expect(finishList).toBeDefined())
    await act(async () =>
      finishName(Response.json({ id: connection.id, displayName: 'Mac' }))
    )
    await screen.findByRole('heading', { name: 'Mac' })
    await act(async () =>
      finishList(
        Response.json({
          csrf: 'fresh-csrf',
          connections: [
            { ...connection, clientName: 'Codex', displayName: null }
          ],
          nextCursor: null
        })
      )
    )
    expect(screen.getByRole('heading', { name: 'Mac' })).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Codex' })
    ).not.toBeInTheDocument()
  })

  it.each([
    ['rename', 'Mac'],
    ['reset', 'Codex']
  ])(
    'preserves a confirmed %s when disconnecting another row fails',
    async (operation, expectedName) => {
      let finishName!: (response: Response) => void
      let finishDisconnect!: (response: Response) => void
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.endsWith('/name'))
            return new Promise<Response>((resolve) => {
              finishName = resolve
            })
          if (url.endsWith('/disconnect'))
            return new Promise<Response>((resolve) => {
              finishDisconnect = resolve
            })
          if (url.endsWith('/completion'))
            return Response.json({ connectionIds: [] })
          return Response.json({
            csrf: 'csrf',
            connections: [
              { ...connection, clientName: 'Codex', displayName: 'Old name' },
              { ...connection, id: 'other', displayName: 'Other connection' }
            ],
            nextCursor: null
          })
        })
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', { hidden: true, name: 'Old name' })
      fireEvent.click(
        screen.getByRole('button', {
          hidden: true,
          name: 'Disconnect connection other'
        })
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Confirm disconnect' })
      )
      await waitFor(() => expect(finishDisconnect).toBeDefined())
      expect(
        screen.getByRole('heading', { hidden: true, name: 'Other connection' })
      ).toBeVisible()
      if (operation === 'rename') {
        await rename(connection.id, expectedName)
      } else {
        await chooseEditAction('Reset name', 'connection-a')
      }
      await waitFor(() => expect(finishName).toBeDefined())
      await act(async () =>
        finishName(
          Response.json({
            id: connection.id,
            displayName: operation === 'reset' ? null : expectedName
          })
        )
      )
      await screen.findByRole('heading', { hidden: true, name: expectedName })
      await act(async () =>
        finishDisconnect(new Response('{}', { status: 503 }))
      )
      expect(
        screen.getAllByText(
          'Connection details changed or are unavailable. Refresh and review again before approving.'
        )[0]
      ).toBeVisible()
      expect(
        screen
          .getAllByRole('heading', {
            hidden: true,
            level: 3,
            name: /^(?!Connection details$)/
          })
          .map((heading) => heading.textContent)
      ).toEqual([expectedName, 'Other connection'])
      fireEvent.click(
        screen.getByRole('button', {
          hidden: true,
          name: 'Disconnect connection other'
        })
      )
      expect(
        screen.getByRole('button', { name: 'Confirm disconnect' })
      ).toBeEnabled()
    }
  )

  it('restores the short-ID fallback when resetting a name without retained client metadata', async () => {
    const { rows } = serveNames()
    Object.assign(rows[0], { clientName: null, displayName: 'Old setup' })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', { name: 'Old setup' })
    await chooseEditAction('Reset name', 'connection-a')
    expect(
      await screen.findByRole('heading', { name: 'Agent connection connecti' })
    ).toBeVisible()
  })
})

describe('ConnectedAgents', () => {
  beforeEach(() => {
    authStateReady.mockResolvedValue(undefined)
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    void router.push('/agents')
  })

  it.each(['click', 'Enter', 'Space'])(
    'keeps the heading, cards and refresh control mounted during a deferred refresh activated by %s',
    async (activation) => {
      const user = userEvent.setup()
      let finish!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const heading = screen.getByRole('heading', { name: 'Your connections' })
      const cardHeading = await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      const headingRow = heading.parentElement!
      const content = headingRow.parentElement!
      const children = Array.from(content.children)
      expect(refresh.textContent).toBe('')
      if (activation === 'click') await user.click(refresh)
      else {
        refresh.focus()
        await user.keyboard(activation === 'Enter' ? '{Enter}' : ' ')
      }
      await waitFor(() => expect(finish).toBeDefined())
      expect(refresh).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Refresh connections' })).toBe(
        refresh
      )
      expect(screen.getByRole('heading', { name: 'Your connections' })).toBe(
        heading
      )
      expect(
        screen.getByRole('heading', { name: 'Agent connection connecti' })
      ).toBe(cardHeading)
      expect(Array.from(content.children)).toEqual(children)
      expect(refresh).toContainElement(
        screen.getByRole('progressbar', { name: 'Loading connections' })
      )
      expect(screen.getAllByRole('progressbar')).toHaveLength(1)
      fireEvent.click(refresh)
      await user.keyboard('{Enter} ')
      expect(fetchPage).toHaveBeenCalledTimes(2)
      await act(async () =>
        finish(
          Response.json({
            csrf: 'csrf-new',
            connections: [
              { ...connection, expiresAt: '2028-01-01T00:00:00.000Z' }
            ],
            nextCursor: null
          })
        )
      )
      expect(
        await screen.findByText(
          `Expires at ${formatConnectionExpiry('2028-01-01T00:00:00.000Z')}`
        )
      ).toBeVisible()
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Agent connection connecti' })
      ).toBe(cardHeading)
    }
  )

  it('waits for the browser session and shows current grant metadata and disables changes while pending or disconnected', async () => {
    let ready!: () => void
    authStateReady.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        ready = resolve
      })
    )
    const fetchPage = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [
              connection,
              { ...connection, id: 'disconnected', status: 'disconnected' },
              { ...connection, id: 'pending', status: 'pending' }
            ],
            nextCursor: null
          })
        )
    )
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(fetchPage).not.toHaveBeenCalled()
    await act(async () => {
      ready()
    })
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    for (const details of screen.getAllByRole('button', {
      name: 'Connection details'
    }))
      fireEvent.click(details)
    expect(screen.getAllByText('Client: client-a')[0]).toBeVisible()
    expect(screen.getAllByText('Selected A')).toHaveLength(3)
    expect(
      screen.getAllByText('Journey b is not currently accessible.')
    ).toHaveLength(3)
    expect(
      screen.getByRole('button', { name: 'Edit connection disconnected' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Edit connection pending' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Disconnect connection pending' })
    ).toBeDisabled()
    for (const id of ['pending', 'disconnected']) {
      expect(
        screen.getByRole('button', { name: `Edit connection ${id}` })
      ).toBeDisabled()
    }
  })

  it.each(['HTTP 503', 'fetch rejection', 'invalid JSON'])(
    'retains loaded cards through %s and retries in the same control',
    async (failure) => {
      const user = userEvent.setup()
      let finish!: (response: Response) => void
      let reject!: (error: Error) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve, rejectResponse) => {
              finish = resolve
              reject = rejectResponse
            })
        )
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'new-csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const card = await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      const heading = screen.getByRole('heading', { name: 'Your connections' })
      const row = heading.parentElement!
      const content = row.parentElement!
      const children = Array.from(content.children)
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      await user.click(refresh)
      await waitFor(() => expect(finish).toBeDefined())
      await act(async () => {
        if (failure === 'fetch rejection')
          reject(new Error('Network unavailable'))
        else
          finish(
            new Response(failure === 'invalid JSON' ? '{' : '{}', {
              status: failure === 'HTTP 503' ? 503 : 200
            })
          )
      })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Refresh and review again/
      )
      expect(
        screen.getByRole('heading', { name: 'Agent connection connecti' })
      ).toBe(card)
      expect(Array.from(content.children).slice(0, children.length)).toEqual(
        children
      )
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      await user.click(refresh)
      await waitFor(() => expect(refresh).toBeEnabled())
      expect(fetchPage).toHaveBeenCalledTimes(3)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(
        screen.getByRole('heading', { name: 'Agent connection connecti' })
      ).toBe(card)
    }
  )

  it('uses the same named control for initial loading, failure and retry', async () => {
    let finish!: (response: Response) => void
    const fetchPage = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValueOnce(
        Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      )
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage()
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const refresh = screen.getByRole('button', { name: 'Refresh connections' })
    expect(refresh).toBeDisabled()
    expect(refresh).toContainElement(
      screen.getByRole('progressbar', { name: 'Loading connections' })
    )
    await waitFor(() => expect(finish).toBeDefined())
    await act(async () => finish(new Response('{}', { status: 503 })))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(refresh).toBeEnabled()
    fireEvent.click(refresh)
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    expect(screen.getByRole('button', { name: 'Refresh connections' })).toBe(
      refresh
    )
    expect(refresh).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each(['account switch', 'sign out', 'browser identity change'])(
    'clears loaded information after %s during a deferred refresh',
    async (change) => {
      let finish!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              finish = resolve
            })
        )
        .mockResolvedValueOnce(
          Response.json({ csrf: 'bob-csrf', connections: [], nextCursor: null })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      const view = render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() => expect(finish).toBeDefined())
      session.firebaseId = change === 'sign out' ? undefined : 'bob'
      if (change !== 'browser identity change') {
        session.ownerId = session.firebaseId
        view.rerender(<ConnectedAgents issuer="https://auth.example" />)
        expect(
          screen.queryByRole('heading', {
            name: 'Agent connection connecti'
          })
        ).not.toBeInTheDocument()
      }
      await act(async () =>
        finish(
          Response.json({
            csrf: 'stale',
            connections: [connection],
            nextCursor: null
          })
        )
      )
      expect(
        screen.queryByRole('heading', { name: 'Agent connection connecti' })
      ).not.toBeInTheDocument()
      if (change === 'account switch')
        expect(
          await screen.findByText('You have no connected agents.')
        ).toBeVisible()
    }
  )

  it.each([
    ['HTTP 503', 'bob'],
    ['fetch rejection', 'bob'],
    ['invalid JSON', 'bob'],
    ['HTTP 503', undefined],
    ['fetch rejection', undefined],
    ['invalid JSON', undefined]
  ])(
    'clears loaded cards and titles after %s when browser identity becomes %s',
    async (failure, firebaseId) => {
      let finish!: (response: Response) => void
      let reject!: (error: Error) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve, rejectResponse) => {
              finish = resolve
              reject = rejectResponse
            })
        )
      vi.stubGlobal('fetch', (url: string) =>
        url.endsWith('/completion')
          ? Response.json({ connectionIds: [] })
          : fetchPage()
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      const card = await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Connection details' })
      )
      expect(screen.getByText('Selected A')).toBeVisible()
      const refresh = screen.getByRole('button', {
        name: 'Refresh connections'
      })
      fireEvent.click(refresh)
      await waitFor(() => expect(finish).toBeDefined())
      session.firebaseId = firebaseId
      await act(async () => {
        if (failure === 'fetch rejection')
          reject(new Error('Network unavailable'))
        else
          finish(
            new Response(failure === 'invalid JSON' ? '{' : '{}', {
              status: failure === 'HTTP 503' ? 503 : 200
            })
          )
      })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /Refresh and review again/
      )
      expect(card).not.toBeInTheDocument()
      expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
      expect(refresh).toBeEnabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(session.ownerId).toBe('alice')
    }
  )

  it('keeps pagination loading separate from the refresh indicator', async () => {
    let finish!: (response: Response) => void
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: 'next'
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve
          })
      )
    vi.stubGlobal('fetch', (url: string) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage()
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    const more = await screen.findByRole('button', {
      name: 'Load more connections'
    })
    fireEvent.click(more)
    await waitFor(() => expect(finish).toBeDefined())
    expect(more).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Refresh connections' })
    ).toBeDisabled()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Agent connection connecti' })
    ).toBeVisible()
    await act(async () =>
      finish(
        Response.json({
          csrf: 'csrf',
          connections: [{ ...connection, id: 'second' }],
          nextCursor: null
        })
      )
    )
    expect(
      await screen.findByRole('heading', { name: 'Agent connection second' })
    ).toBeVisible()
  })

  it.each(['renew', 'disconnect'])(
    'does not show the refresh spinner during %s or its list reconciliation',
    async (action) => {
      let finish!: (response: Response) => void
      let reconcile!: (response: Response) => void
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              reconcile = resolve
            })
        )
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url.endsWith('/completion'))
            return Response.json({ connectionIds: [] })
          if (url.endsWith('/review'))
            return Response.json({
              reviewToken: 'review',
              duration: 'week',
              previewExpiresAt: connection.expiresAt,
              previousExpiresAt: connection.expiresAt,
              version: 7
            })
          if (url.endsWith('/approve') || url.endsWith('/disconnect'))
            return new Promise<Response>((resolve) => {
              finish = resolve
            })
          if (url.endsWith('/access-options'))
            return Response.json({ journeys: connection.journeys })
          return fetchPage()
        })
      )
      render(<ConnectedAgents issuer="https://auth.example" />)
      if (action === 'renew') {
        await chooseEditAction('Renew', connection.id)
      } else {
        fireEvent.click(
          await screen.findByRole('button', {
            name: 'Disconnect connection connection-a'
          })
        )
      }
      if (action === 'renew') fireEvent.click(saveButton())
      const approve =
        action === 'renew'
          ? await findReviewedSave()
          : await screen.findByRole('button', { name: 'Confirm disconnect' })
      fireEvent.click(approve)
      await waitFor(() => expect(finish).toBeDefined())
      expect(approve).toBeDisabled()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      await act(async () =>
        finish(Response.json({ expiresAt: connection.expiresAt }))
      )
      await waitFor(() => expect(reconcile).toBeDefined())
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(screen.getByText('Agent connection connecti')).toBeVisible()
      await act(async () =>
        reconcile(
          Response.json({
            csrf: 'new-csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      )
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    }
  )

  it.each([
    { status: 'pending', change: null },
    {
      status: 'active',
      change: { id: 'change', kind: 'access', status: 'pending' }
    },
    {
      status: 'pending',
      credentialsPending: true,
      change: { id: 'change', kind: 'access', status: 'pending' }
    }
  ] as const)(
    'blocks every card action for server pending state %j until settlement',
    async (pending) => {
      let settled = false
      const fetchConnection = vi.fn(async () =>
        Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              ...pending,
              displayName: 'Named agent',
              ...(settled
                ? {
                    status: 'active',
                    change: { id: 'change', kind: 'access', status: 'complete' }
                  }
                : {})
            }
          ],
          nextCursor: null
        })
      )
      vi.stubGlobal('fetch', fetchConnection)
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Named agent'
      })
      const actions = [
        screen.getByRole('button', { name: 'Edit connection connection-a' }),
        screen.getByRole('button', {
          name: 'Disconnect connection connection-a'
        })
      ]
      for (const button of actions) {
        expect(button).toBeDisabled()
        await user.click(button)
        button.focus()
        await user.keyboard('{Enter} ')
      }
      expect(actions[0].closest('[aria-busy]')).toHaveAttribute(
        'aria-busy',
        'true'
      )
      expect(fetchConnection.mock.calls).toHaveLength(2)
      expect(
        screen.queryByRole('button', { name: 'Confirm disconnect' })
      ).not.toBeInTheDocument()
      settled = true
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() =>
        actions.forEach((button) => expect(button).toBeEnabled())
      )
      expect(actions[0].closest('[aria-busy]')).toHaveAttribute(
        'aria-busy',
        'false'
      )
    }
  )

  it.each(['en-US', 'en-GB'])(
    'previews shortening in %s before approval and shows the final expiry',
    async (locale) => {
      const previousLocale = router.locale
      router.locale = locale
      try {
        const requests: Array<{ url: string; body: Record<string, unknown> }> =
          []
        const estimatedExpiry = '2026-11-23T10:00:00.000Z'
        const finalExpiry = '2026-11-23T10:00:30.000Z'
        let approved = false
        vi.stubGlobal(
          'fetch',
          vi.fn(async (url: string, init: RequestInit) => {
            const body = JSON.parse(init.body as string) as Record<
              string,
              unknown
            >
            requests.push({ url, body })
            if (url.endsWith('/approve')) approved = true
            return new Response(
              JSON.stringify(
                url.endsWith('/review')
                  ? {
                      reviewToken: 'review-token',
                      duration: 'week',
                      previewExpiresAt: estimatedExpiry,
                      previousExpiresAt: connection.expiresAt,
                      version: 7
                    }
                  : url.endsWith('/approve')
                    ? { expiresAt: finalExpiry }
                    : {
                        csrf: 'csrf',
                        connections: [
                          approved
                            ? {
                                ...connection,
                                version: 8,
                                status: 'pending',
                                credentialsPending: true,
                                expiresAt: finalExpiry
                              }
                            : connection
                        ],
                        nextCursor: null
                      }
              )
            )
          })
        )
        render(<ConnectedAgents issuer="https://auth.example" />)
        const listExpiry = await screen.findByText(
          `Expires at ${formatConnectionExpiry(connection.expiresAt, locale)}`
        )
        expect(listExpiry).toHaveAttribute('datetime', connection.expiresAt)
        await chooseEditAction('Renew', 'connection-a')
        expect(
          screen.getByRole('combobox', { name: 'Renew for' })
        ).toHaveTextContent('One week')
        fireEvent.click(saveButton())
        expect(
          await screen.findByText(/If approved now, access expires at/)
        ).toBeVisible()
        const deadline = screen
          .getByText(/If approved now, access expires at/)
          .textContent.split('If approved now, access expires at ')[1]
          .split('. The chosen')[0]
        expect(deadline).toContain(
          new Date(estimatedExpiry).toLocaleDateString(locale, {
            day: 'numeric',
            month: 'long',
            year: 'numeric'
          })
        )
        expect(deadline).toContain(
          new Date(estimatedExpiry).toLocaleTimeString(locale, {
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
            timeZoneName: 'short'
          })
        )
        expect(
          screen.getByText(
            /This duration shortens the current connection lifetime/
          )
        ).toBeVisible()
        expect(
          requests.some((request) => request.url.endsWith('/approve'))
        ).toBe(false)
        fireEvent.click(saveButton())
        expect(
          await screen.findByText(/Connection renewed until/)
        ).toBeVisible()
        expect(
          await screen.findByText(
            `Expires at ${formatConnectionExpiry(finalExpiry, locale)}`
          )
        ).toHaveAttribute('datetime', finalExpiry)
        expect(screen.queryByText(/If approved now/)).not.toBeInTheDocument()
        expect(
          screen.queryByText(
            `Expires at ${formatConnectionExpiry(connection.expiresAt, locale)}`
          )
        ).not.toBeInTheDocument()
        expect(
          requests.find((request) => request.url.endsWith('/approve'))?.body
        ).toEqual({
          csrf: 'csrf',
          expectedVersion: 7,
          clientId: 'client-a',
          reviewToken: 'review-token'
        })
      } finally {
        router.locale = previousLocale
      }
    }
  )

  it('requires another review after a stale or denied approval', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify(
              url.endsWith('/review')
                ? {
                    reviewToken: 'review',
                    previewExpiresAt: '2026-11-23T10:00:00.000Z',
                    previousExpiresAt: connection.expiresAt,
                    version: 7
                  }
                : { csrf: 'csrf', connections: [connection], nextCursor: null }
            ),
            { status: url.endsWith('/approve') ? 409 : 200 }
          )
      )
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Renew', 'connection-a')
    fireEvent.click(saveButton())
    fireEvent.click(await findReviewedSave())
    expect(
      await screen.findByText(/Could not save connection changes/)
    ).toBeVisible()
    expect(reviewNotice()).not.toBeInTheDocument()
  })
})

describe('connection management boundaries', () => {
  beforeEach(() => {
    authStateReady.mockResolvedValue(undefined)
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
  })

  afterEach(() => vi.unstubAllGlobals())

  it('does not load connections without an authenticated owner', async () => {
    session.ownerId = undefined
    const fetchPage = vi.fn()
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchPage).not.toHaveBeenCalled()
    expect(
      screen.queryByRole('button', { name: /Edit connection/ })
    ).not.toBeInTheDocument()
  })

  it('rejects a browser identity that differs from the server session', async () => {
    session.firebaseId = 'bob'
    const fetchPage = vi.fn()
    vi.stubGlobal('fetch', fetchPage)
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connection details changed or are unavailable'
    )
    expect(fetchPage).not.toHaveBeenCalled()
  })

  it('discards a response if the browser identity changes during the request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        session.firebaseId = 'bob'
        return new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
  })

  it('refreshes an unfinished approval as Pending, then shows Active after client completion', async () => {
    const row: AgentConnection = {
      ...connection,
      status: 'pending',
      credentialsPending: true
    }
    const fetchPage = vi.fn(async () =>
      Response.json({
        csrf: 'csrf',
        connections: [row],
        nextCursor: null
      })
    )
    vi.stubGlobal('fetch', (url: string) => {
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: [] })
      if (url.endsWith('/access-options'))
        return Response.json({ journeys: connection.journeys })
      return fetchPage()
    })
    const guidance =
      'Reconnect from your agent to get new credentials for this connection.'
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(
      await screen.findByText('Pending', { selector: '.MuiChip-label' })
    ).toBeVisible()
    expect(screen.getByText(guidance)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(
      screen.getByText('Pending', { selector: '.MuiChip-label' })
    ).toBeVisible()
    expect(
      screen.queryByText('Active', { selector: '.MuiChip-label' })
    ).not.toBeInTheDocument()
    expect(screen.getByText(guidance)).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Disconnect connection connection-a' })
    ).toBeEnabled()
    await openEdit(row.id)
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Access' })
      ).not.toHaveAttribute('aria-disabled', 'true')
    )
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Access' }))
    expect(
      screen.getByRole('option', { name: 'View and edit drafts' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('option', { name: 'View only' }))
    closeEdit()
    row.status = 'active'
    row.credentialsPending = false
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(
      await screen.findByText('Active', { selector: '.MuiChip-label' })
    ).toBeVisible()
    expect(
      screen.queryByText('Pending', { selector: '.MuiChip-label' })
    ).not.toBeInTheDocument()
    expect(screen.queryByText(guidance)).not.toBeInTheDocument()
    await openEdit(row.id)
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'Access' })
      ).not.toHaveAttribute('aria-disabled', 'true')
    )
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Access' }))
    expect(screen.getByRole('option', { name: 'View only' })).toBeVisible()
    expect(
      screen.getByRole('option', { name: 'View and edit drafts' })
    ).toBeVisible()
  })

  it('appends another page, then replaces the list on refresh and retains it on failure', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: 'cursor-a'
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [
              {
                ...connection,
                id: 'second-connection',
                mode: 'edit',
                status: 'expired',
                credentialsPending: true
              }
            ],
            nextCursor: null
          })
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ csrf: 'csrf', connections: [], nextCursor: null })
        )
      )
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      url.endsWith('/completion')
        ? Response.json({ connectionIds: [] })
        : fetchPage(url, init)
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Load more connections' })
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection second-c'
      })
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Agent connection connecti' })
    ).toBeVisible()
    expect(screen.getByText('View and edit drafts')).toBeVisible()
    expect(screen.getByText('Expired')).toBeVisible()
    expect(
      screen.getByText(
        'Reconnect from your agent to get new credentials for this connection.'
      )
    ).toBeVisible()
    expect(fetchPage.mock.calls[1]).toEqual([
      '/api/agent-oauth/connections',
      expect.objectContaining({
        credentials: 'include',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer session-token',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ after: 'cursor-a' })
      })
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(
      await screen.findByText('You have no connected agents.')
    ).toBeVisible()
    expect(
      screen.queryByText('Connection: connection-a')
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByText('You have no connected agents.')).toBeVisible()
  })

  it('requires a fresh review after review failure or changing the chosen duration', async () => {
    const requests: Array<Record<string, unknown>> = []
    let reviews = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push(
          JSON.parse(init.body as string) as Record<string, unknown>
        )
        if (url.endsWith('/review')) {
          reviews++
          if (reviews === 1) return new Response('{}', { status: 409 })
          return new Response(
            JSON.stringify({
              reviewToken: 'review',
              version: 7,
              previewExpiresAt: '2028-01-01T00:00:00.000Z',
              previousExpiresAt: connection.expiresAt
            })
          )
        }
        return new Response(
          JSON.stringify({
            csrf: 'csrf',
            connections: [connection],
            nextCursor: null
          })
        )
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Renew', 'connection-a')
    fireEvent.click(saveButton())
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(reviewNotice()).not.toBeInTheDocument()
    await waitFor(() => expect(saveButton()).toBeEnabled())
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Renew for' }))
    fireEvent.click(await screen.findByRole('option', { name: 'One month' }))
    fireEvent.click(saveButton())
    expect(await findReviewedSave()).toBeVisible()
    expect(requests.at(-1)).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      duration: 'month'
    })
    expect(
      screen.queryByText(
        'This duration shortens the current connection lifetime.'
      )
    ).not.toBeInTheDocument()
    selectEditOption('Renew for', 'One day')
    expect(reviewNotice()).not.toBeInTheDocument()
    expect(
      screen.getByRole('combobox', { name: 'Renew for' })
    ).toHaveTextContent('One day')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('reviews the selected journeys and View only before a bound access approval, then shows Pending', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    let changed = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>
        requests.push({ url, body })
        if (url.endsWith('/access-options'))
          return Response.json({
            journeys: [
              { id: 'a', title: 'Selected A' },
              { id: 'c', title: 'New C' }
            ]
          })
        if (url.endsWith('/access-review'))
          return Response.json({
            reviewToken: 'access-token',
            version: 7,
            mode: 'view',
            expiresAt: connection.expiresAt,
            journeys: [
              { id: 'a', title: 'Selected A' },
              { id: 'c', title: 'New C' }
            ]
          })
        if (url.endsWith('/access-approve')) {
          changed = true
          return Response.json({ status: 'pending' })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              status: changed ? 'pending' : 'active',
              change: changed
                ? { id: 'change', kind: 'access', status: 'pending' }
                : null
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Change access', 'connection-a')
    fireEvent.click(await screen.findByRole('checkbox', { name: 'New C' }))
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Journey b is not currently accessible.'
      })
    )
    fireEvent.click(saveButton())
    expect(await findReviewedSave()).toBeEnabled()
    expect(
      requests.find((r) => r.url.endsWith('/access-review'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      journeyIds: ['a', 'c'],
      mode: 'view'
    })
    expect(requests.some((r) => r.url.endsWith('/access-approve'))).toBe(false)
    fireEvent.click(saveButton())
    expect(
      await screen.findByText(/Pending: new work is blocked/)
    ).toBeVisible()
    expect(
      requests.find((r) => r.url.endsWith('/access-approve'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      reviewToken: 'access-token'
    })
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-a' })
    ).toBeDisabled()
    expect(
      screen.getByText(
        'Expires at ' + formatConnectionExpiry(connection.expiresAt)
      )
    ).toBeVisible()
  })

  it('requires explicit disconnect confirmation and removes the confirmed connection', async () => {
    let disconnected = false
    const requests: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/disconnect')) {
          disconnected = true
          requests.push(
            JSON.parse(init.body as string) as Record<string, unknown>
          )
          return Response.json({
            status: 'complete',
            changeId: 'change',
            version: 8
          })
        }
        return Response.json({
          csrf: 'csrf',
          connections: disconnected ? [] : [connection],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Disconnect connection connection-a'
      })
    )
    expect(requests).toHaveLength(0)
    expect(
      screen.getByText(/Saved journeys and successful media are kept/)
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Agent connection connecti' })
      ).not.toBeInTheDocument()
    )
    expect(requests).toEqual([
      { csrf: 'csrf', expectedVersion: 7, clientId: 'client-a' }
    ])
    expect(
      screen.queryByRole('button', {
        name: 'Edit connection connection-a'
      })
    ).not.toBeInTheDocument()
  })

  it('keeps owner disconnect available when journey titles cannot be loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          csrf: 'csrf',
          titlesUnavailable: true,
          connections: [
            { ...connection, journeys: [{ id: 'a', title: null }] }
          ],
          nextCursor: null
        })
      )
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    expect(
      await screen.findByText(
        'Journey titles are unavailable. You can still disconnect a connection.'
      )
    ).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Disconnect connection connection-a' })
    )
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(screen.queryByText('Selected A')).not.toBeInTheDocument()
  })

  it.each(['view', 'edit'] as const)(
    'explains dynamic and fixed %s access without membership controls or requests',
    async (mode) => {
      let disconnected = false
      const fetchConnection = vi.fn(async (url: string) => {
        if (url.endsWith('/disconnect')) {
          disconnected = true
          return Response.json({ status: 'complete' })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              mode,
              status: disconnected ? 'disconnected' : 'active',
              policy: 'eligible-journeys',
              policyVersion: 1,
              journeys: []
            },
            { ...connection, id: 'legacy', mode }
          ],
          nextCursor: null
        })
      })
      vi.stubGlobal('fetch', fetchConnection)
      render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      expect(
        screen.queryByRole('button', { name: /eligible journeys/i })
      ).not.toBeInTheDocument()
      for (const details of screen.getAllByRole('button', {
        name: 'Connection details'
      }))
        fireEvent.click(details)
      const dynamicCard = within(
        screen
          .getByRole('heading', { name: 'Agent connection connecti' })
          .closest('[aria-busy]') as HTMLElement
      )
      const fixedCard = within(
        screen
          .getByRole('heading', { name: 'Agent connection legacy' })
          .closest('[aria-busy]') as HTMLElement
      )
      expect(dynamicCard.getByText('Client: client-a')).toBeVisible()
      expect(dynamicCard.getByText('Connection: connection-a')).toBeVisible()
      expect(
        dynamicCard.getByText(/All current and future AI-enabled journeys/)
      ).toBeVisible()
      expect(
        dynamicCard.queryByText(/content and media changes are unavailable/)
      ).not.toBeInTheDocument()
      expect(
        dynamicCard.getByText(mode === 'view' ? 'View only' : 'View and edit')
      ).toBeVisible()
      expect(fixedCard.getByText('Connection: legacy')).toBeVisible()
      expect(
        fixedCard.getByText(
          /Only the journeys selected when you approved this connection/
        )
      ).toBeVisible()
      expect(
        fixedCard.queryByText(/All current and future AI-enabled journeys/)
      ).not.toBeInTheDocument()
      expect(
        fixedCard.getByText(
          mode === 'view' ? 'View only' : 'View and edit drafts'
        )
      ).toBeVisible()
      expect(fixedCard.getByText('Selected A')).toBeVisible()
      expect(
        fixedCard.getByText('Journey b is not currently accessible.')
      ).toBeVisible()
      fireEvent.click(
        dynamicCard.getByRole('button', {
          name: 'Disconnect connection connection-a'
        })
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Confirm disconnect' })
      )
      await waitFor(() =>
        expect(dynamicCard.getByText('Disconnected')).toBeVisible()
      )
      expect(
        fetchConnection.mock.calls.some(([url]) => url.endsWith('/disconnect'))
      ).toBe(true)
      expect(
        fetchConnection.mock.calls.some(([url]) => url.endsWith('/members'))
      ).toBe(false)
    }
  )

  it('reviews a dynamic mode change without a journey picker and requires fresh review after denied approval', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(init.body as string) })
        if (url.endsWith('/access-review'))
          return Response.json({
            reviewToken: 'bound-review',
            version: 7,
            mode: 'edit',
            expiresAt: connection.expiresAt,
            journeys: []
          })
        if (url.endsWith('/access-approve'))
          return new Response('{}', { status: 409 })
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...connection,
              policy: 'eligible-journeys',
              policyVersion: 1,
              journeys: []
            }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Change access', 'connection-a')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Access' })).toHaveTextContent(
      'View only'
    )
    selectEditOption('Access', 'View and edit')
    fireEvent.click(saveButton())
    await findReviewedSave()
    expect(
      within(screen.getByRole('alert')).getByText('View and edit')
    ).toBeVisible()
    expect(
      requests.find((r) => r.url.endsWith('/access-review'))?.body
    ).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a',
      mode: 'edit',
      journeyIds: []
    })
    expect(requests.some((r) => r.url.endsWith('/access-options'))).toBe(false)
    expect(requests.some((r) => r.url.endsWith('/access-approve'))).toBe(false)
    fireEvent.click(saveButton())
    expect(
      await screen.findByText(/Could not save connection changes/)
    ).toBeVisible()
    expect(reviewNotice()).not.toBeInTheDocument()
    expect(saveButton()).toBeEnabled()
  })

  it('renews one of two dynamic connections with no members and displays the server-approved shorter date', async () => {
    let renewed = false
    const expiresAt = '2026-12-02T10:00:20.000Z'
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({ url, body: JSON.parse(init.body as string) })
        if (url.endsWith('/review'))
          return Response.json({
            reviewToken: 'renewal',
            version: 7,
            previousExpiresAt: connection.expiresAt,
            previewExpiresAt: '2026-12-02T10:00:00.000Z'
          })
        if (url.endsWith('/approve')) {
          renewed = true
          return Response.json({ expiresAt })
        }
        const dynamic = {
          ...connection,
          policy: 'eligible-journeys',
          policyVersion: 1,
          journeys: []
        }
        return Response.json({
          csrf: 'csrf',
          connections: [
            {
              ...dynamic,
              expiresAt: renewed ? expiresAt : connection.expiresAt,
              version: renewed ? 8 : 7,
              status: renewed ? 'pending' : 'active',
              credentialsPending: renewed
            },
            { ...dynamic, id: 'second-connection' }
          ],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Renew', 'connection-a')
    expect(screen.getByRole('combobox', { name: 'Access' })).toHaveTextContent(
      'View only'
    )
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Renew for' }))
    fireEvent.click(await screen.findByRole('option', { name: 'One day' }))
    fireEvent.click(saveButton())
    expect(
      await screen.findByText(
        /This duration shortens the current connection lifetime/
      )
    ).toBeVisible()
    fireEvent.click(saveButton())
    expect(await screen.findByText(/Connection renewed until/)).toBeVisible()
    expect(
      screen.getByText('Expires at ' + formatConnectionExpiry(expiresAt))
    ).toBeVisible()
    expect(
      screen.getByText(
        'Expires at ' + formatConnectionExpiry(connection.expiresAt)
      )
    ).toBeVisible()
    expect(requests.find((r) => r.url.endsWith('/review'))).toMatchObject({
      url: '/api/agent-oauth/connections/connection-a/review',
      body: { duration: 'day', clientId: 'client-a', expectedVersion: 7 }
    })
    expect(
      requests.filter((r) => r.url.includes('/connection-b/'))
    ).toHaveLength(0)
  })
})

// Onboarding and existing connection management have independent rollout behavior.
describe('ConnectedAgents onboarding', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      }))
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    void router.push('/agents')
  })

  it.each([
    [320, false],
    [899, false],
    [900, true],
    [1200, true]
  ] as const)(
    'uses responsive CSS on the server-rendered add action at %ipx',
    (width, hasVisibleLabel) => {
      vi.stubGlobal('matchMedia', createMatchMedia(width))
      const cache = createCache({ key: 'agent-setup-ssr' })
      const setup = (
        <CacheProvider value={cache}>
          <ThemeProvider>
            <FlagsProvider flags={{ nextstepsMcp: true }}>
              <AgentSetup />
            </FlagsProvider>
          </ThemeProvider>
        </CacheProvider>
      )
      const container = document.createElement('div')
      container.innerHTML = renderToString(setup)
      const add = within(container).getByRole('button', {
        name: 'Add an agent'
      })
      const label = within(add).getByText('Add an agent')
      const icon = add.querySelector('.MuiButton-startIcon')
      render(setup)
      function rulesAtWidth(element: Element, rules: CSSRuleList | CSSRule[]) {
        const matchingRules: CSSStyleRule[] = []
        for (const rule of Array.from(rules)) {
          if (rule.type === CSSRule.MEDIA_RULE) {
            const mediaRule = rule as CSSMediaRule
            if (mediaQuery.match(mediaRule.conditionText, { width }))
              matchingRules.push(...rulesAtWidth(element, mediaRule.cssRules))
          }
          if (rule.type === CSSRule.STYLE_RULE) {
            const styleRule = rule as CSSStyleRule
            if (styleRule.selectorText.includes('::')) continue
            if (element.matches(styleRule.selectorText))
              matchingRules.push(styleRule)
          }
        }
        return matchingRules
      }
      try {
        const rules = cache.sheet.tags.flatMap((tag) =>
          Array.from(tag.sheet!.cssRules)
        )
        const stylesAtWidth = (element: Element) =>
          Object.assign(
            {},
            ...rulesAtWidth(element, rules)
              .sort(
                (first, second) =>
                  (first.selectorText.match(/\./g)?.length ?? 0) -
                  (second.selectorText.match(/\./g)?.length ?? 0)
              )
              .map((rule) =>
                Object.fromEntries(
                  Array.from(rule.style).map((property) => [
                    property,
                    rule.style.getPropertyValue(property)
                  ])
                )
              )
          ) as Record<string, string>
        expect(stylesAtWidth(label).display).toBe(
          hasVisibleLabel ? 'inline' : 'none'
        )
        expect(stylesAtWidth(add)['min-width']).toBe(
          hasVisibleLabel ? '64px' : '44px'
        )
        expect(icon).not.toBeNull()
        expect(stylesAtWidth(icon!)['margin-right']).toBe(
          hasVisibleLabel ? '8px' : '0'
        )
        expect(within(container).getAllByRole('button')).toHaveLength(1)
      } finally {
        cache.sheet.flush()
      }
    }
  )

  it.each([320, 899, 900, 1200])(
    'opens setup by keyboard with an accessible add action at %ipx',
    async (width) => {
      vi.stubGlobal('matchMedia', createMatchMedia(width))
      const user = userEvent.setup()
      render(
        <FlagsProvider flags={{ nextstepsMcp: true }}>
          <MainPanelHeader title="Connected agents">
            <AgentSetup />
          </MainPanelHeader>
        </FlagsProvider>
      )

      const add = screen.getByRole('button', { name: 'Add an agent' })
      expect(add).toHaveAccessibleName('Add an agent')
      expect(screen.getByText('Connected agents')).toBeVisible()
      await user.tab()
      expect(add).toHaveFocus()
      await user.keyboard('{Enter}')
      expect(
        screen.getByRole('dialog', { name: 'Set up your AI agent' })
      ).toBeVisible()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(add).toHaveFocus()
      expect(screen.getByText('Connected agents')).toBeVisible()
    }
  )

  it.each([false, undefined])(
    'keeps management available when the onboarding flag is %s',
    async (flag) => {
      render(
        <FlagsProvider flags={flag === undefined ? {} : { nextstepsMcp: flag }}>
          <AgentSetup />
          <ConnectedAgents issuer="https://auth.example" />
        </FlagsProvider>
      )
      expect(
        await screen.findByRole('heading', {
          name: 'Agent connection connecti'
        })
      ).toBeVisible()
      expect(
        screen.getByRole('button', {
          name: 'Disconnect connection connection-a'
        })
      ).toBeEnabled()
      expect(screen.queryByText('Set up your AI agent')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Add an agent' })
      ).not.toBeInTheDocument()
    }
  )

  it('opens focused setup over the connections and restores focus when closed', async () => {
    const expectedPrompt = `Help me connect NextSteps MCP to the AI client I’m using at https://mcp.example/mcp.

For a publicly reachable URL, prefer the client’s hosted connector setup. Use the official NextSteps connector if it points to this environment, or add the URL as a custom hosted connector. If hosted setup is unavailable or fails, try the client’s native Streamable HTTP MCP setup. For a localhost or private network URL, start with native setup.

If you can start the connection, go ahead. Otherwise, show me the exact settings or commands to use. If the client supports choosing scopes, request journeys:read and journeys:edit. I’ll choose View only or View and edit and approve on the Next Steps Connect an agent page.

Once I approve, list the journeys I can access. If setup fails, tell me which connection path you tried, where it stopped, and the exact error.

If the list is empty, tell me that no journeys are available to this connection yet. Ask me to check Allow AI editing in the settings for each existing journey I want you to edit in NextSteps and turn it on where needed. Once I confirm, retry listing the journeys I can access.`
    const user = userEvent.setup()
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    render(
      <SnackbarProvider>
        <FlagsProvider flags={{ nextstepsMcp: true }}>
          <McpOnboardingProvider
            value={{
              issuer: 'https://auth.example',
              publicUrl: 'https://mcp.example/mcp'
            }}
          >
            <AgentSetup />
            <ConnectedAgents issuer="https://auth.example" />
          </McpOnboardingProvider>
        </FlagsProvider>
      </SnackbarProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
    ).toBeVisible()
    const add = screen.getByRole('button', { name: 'Add an agent' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(add)
    expect(
      screen.getByRole('dialog', { name: 'Set up your AI agent' })
    ).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Manual setup' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Agent setup' })).toBeVisible()
    expect(
      within(screen.getByRole('dialog'))
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual(['Agent setup', 'Manual setup'])
    const promptCopy = screen.getByRole('button', { name: 'Copy setup prompt' })
    const urlCopy = screen.getByRole('button', { name: 'Copy MCP URL' })
    expect(promptCopy.compareDocumentPosition(urlCopy)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(screen.getByText('OR')).toBeVisible()
    expect(screen.queryByText('Connection access')).not.toBeInTheDocument()
    expect(screen.getByText(/Help me connect NextSteps MCP/).textContent).toBe(
      expectedPrompt
    )
    fireEvent.click(promptCopy)
    await waitFor(() =>
      expect(writeText).toHaveBeenLastCalledWith(expectedPrompt)
    )
    expect(await screen.findByText('Prompt copied')).toBeVisible()
    expect(screen.getByRole('dialog')).toBeVisible()
    fireEvent.click(urlCopy)
    await waitFor(() =>
      expect(writeText).toHaveBeenLastCalledWith('https://mcp.example/mcp')
    )
    expect(await screen.findByText('Link copied')).toBeVisible()
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'ChatGPT setup guide' })
    ).toHaveAttribute(
      'href',
      'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt'
    )
    expect(
      screen.getByRole('link', { name: 'ChatGPT setup guide' })
    ).toHaveAttribute('target', '_blank')
    expect(
      screen.getByRole('link', { name: 'ChatGPT setup guide' })
    ).toHaveAttribute('rel', 'noopener noreferrer')
    expect(
      screen.getByRole('link', { name: 'Claude setup guide' })
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Claude Code setup guide' })
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Codex setup guide' })
    ).toBeVisible()
    expect(screen.getByText(/original Connected agents tab/)).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(add).toHaveFocus()
  })

  it.each([
    ['Copy MCP URL', 'Link copied', 'Could not copy the link. Try again.'],
    [
      'Copy setup prompt',
      'Prompt copied',
      'Could not copy the setup prompt. Try again.'
    ]
  ])(
    'keeps setup open when %s is denied and allows retry',
    async (label, success, failure) => {
      const user = userEvent.setup()
      const writeText = vi
        .fn()
        .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
        .mockResolvedValueOnce(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText }
      })
      render(
        <SnackbarProvider>
          <FlagsProvider flags={{ nextstepsMcp: true }}>
            <McpOnboardingProvider
              value={{ issuer: null, publicUrl: 'https://mcp.example/mcp' }}
            >
              <AgentSetup />
            </McpOnboardingProvider>
          </FlagsProvider>
        </SnackbarProvider>
      )
      await user.click(screen.getByRole('button', { name: 'Add an agent' }))
      const copy = screen.getByRole('button', { name: label })
      copy.focus()
      await user.keyboard('{Enter}')
      expect(await screen.findByRole('alert')).toHaveTextContent(failure)
      expect(screen.getByRole('dialog')).toBeVisible()
      expect(copy).toHaveFocus()
      await user.keyboard('{Enter}')
      expect(await screen.findByText(success)).toBeVisible()
      expect(screen.queryByText(failure)).not.toBeInTheDocument()
      expect(screen.getByRole('dialog')).toBeVisible()
      expect(writeText).toHaveBeenCalledTimes(2)
    }
  )

  it.each([
    { policy: 'eligible-journeys', editLabel: 'View and edit', journeys: [] },
    {
      policy: 'fixed-journeys',
      editLabel: 'View and edit drafts',
      journeys: connection.journeys
    }
  ])(
    'follows the access setup help through $policy edit and approval controls',
    async ({ policy, editLabel, journeys }) => {
      const review = vi.fn()
      const approve = vi.fn()
      const row: AgentConnection = {
        ...connection,
        policy,
        policyVersion: 1,
        journeys
      }
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init: RequestInit) => {
          if (url.endsWith('/access-options'))
            return Response.json({ journeys })
          if (url.endsWith('/access-review')) {
            review(JSON.parse(init.body as string))
            return Response.json({
              reviewToken: 'access-review',
              version: 7,
              mode: 'edit',
              journeys
            })
          }
          if (url.endsWith('/access-approve')) {
            approve(JSON.parse(init.body as string))
            row.version = 8
            row.mode = 'edit'
            return Response.json({ version: 8, status: 'active' })
          }
          return Response.json({
            csrf: 'csrf',
            connections: [row],
            nextCursor: null
          })
        })
      )
      await router.push('/agents?help=access#setup')
      render(
        <FlagsProvider flags={{ nextstepsMcp: true }}>
          <McpOnboardingProvider
            value={{
              issuer: 'https://auth.example',
              publicUrl: 'https://mcp.example/mcp'
            }}
          >
            <AgentSetup />
            <ConnectedAgents issuer="https://auth.example" />
          </McpOnboardingProvider>
        </FlagsProvider>
      )
      expect(await screen.findByRole('dialog')).toBeVisible()
      expect(screen.getByText('Connection access')).toBeVisible()
      const help = screen.getByText(
        /Your agent has View only access/
      ).textContent
      expect(help).toContain(
        'View and edit for connections that can access eligible journeys'
      )
      expect(help).toContain(
        'View and edit drafts for connections limited to selected journeys'
      )
      expect(
        screen.getByRole('heading', { name: 'Manual setup' })
      ).toBeVisible()
      expect(screen.getByRole('heading', { name: 'Agent setup' })).toBeVisible()
      expect(
        screen.getByRole('link', { name: 'ChatGPT setup guide' })
      ).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Done' }))
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      expect(router.asPath).toBe('/agents')
      expect(screen.getByRole('button', { name: 'Add an agent' })).toHaveFocus()

      const edit = await screen.findByRole('button', {
        name: 'Edit connection connection-a'
      })
      expect(help).toContain(edit.textContent)
      fireEvent.click(edit)
      expect(
        screen.getByRole('combobox', { name: 'Access' })
      ).toHaveTextContent('View only')
      await waitFor(() =>
        expect(screen.getByRole('combobox', { name: 'Access' })).toBeEnabled()
      )
      fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Access' }))
      const editAccess = screen.getByRole('option', { name: editLabel })
      expect(help).toContain(editAccess.textContent)
      fireEvent.click(editAccess)
      const save = saveButton()
      expect(help).toContain(save.textContent)
      fireEvent.click(save)
      await findReviewedSave()
      expect(review).toHaveBeenCalledWith({
        csrf: 'csrf',
        expectedVersion: 7,
        clientId: 'client-a',
        mode: 'edit',
        journeyIds: journeys.map(({ id }) => id)
      })
      expect(approve).not.toHaveBeenCalled()
      fireEvent.click(saveButton())
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      expect(approve).toHaveBeenCalledWith({
        csrf: 'csrf',
        clientId: 'client-a',
        expectedVersion: 7,
        reviewToken: 'access-review'
      })
    }
  )

  it('copies the configured resource URL even when the OAuth issuer is missing', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider
          value={{ issuer: null, publicUrl: 'http://localhost:15410/mcp' }}
        >
          <AgentSetup />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('http://localhost:15410/mcp')
    )
  })

  it.each([null, '', 'invalid', 'https://mcp.example/mcp?token=secret'])(
    'keeps instructions readable and disables unavailable copy actions for %s',
    async (publicUrl) => {
      const writeText = vi.fn()
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText }
      })
      render(
        <SnackbarProvider>
          <FlagsProvider flags={{ nextstepsMcp: true }}>
            <McpOnboardingProvider value={{ issuer: null, publicUrl }}>
              <AgentSetup />
            </McpOnboardingProvider>
          </FlagsProvider>
        </SnackbarProvider>
      )
      fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
      expect(screen.getByRole('dialog')).toBeVisible()
      expect(screen.getByText(/Add a custom MCP connection/)).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Copy MCP URL' })
      ).toBeDisabled()
      expect(
        screen.getByRole('button', { name: 'Copy setup prompt' })
      ).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Copy MCP URL' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The MCP server URL is unavailable. Try again later.'
      )
      fireEvent.click(screen.getByRole('button', { name: 'Copy setup prompt' }))
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The MCP server URL is unavailable. Try again later.'
      )
      expect(writeText).not.toHaveBeenCalled()
    }
  )

  it.each([
    null,
    '',
    'invalid',
    'http://remote.invalid',
    'https://user:secret@auth.example'
  ])(
    'reports unavailable connection actions without requesting an invalid issuer: %s',
    async (issuer) => {
      const request = vi.fn()
      vi.stubGlobal('fetch', request)
      render(<ConnectedAgents issuer={issuer} />)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Connection details changed or are unavailable.'
      )
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(request).not.toHaveBeenCalled()
    }
  )

  it('keeps connection management available without a public endpoint', async () => {
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <ConnectedAgents issuer="https://auth.example" />
      </FlagsProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Copy MCP URL' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Help me connect NextSteps MCP/)
    ).not.toBeInTheDocument()
  })
})

describe('verified agent completion', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    void router.push('/agents')
  })

  it('shows an Active row before callback completion without success, then announces verified completion once across refresh and reload', async () => {
    await router.push('/agents?connected=true')
    let verified = false
    let consumed = false
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/completion')) {
        const connectionIds = verified && !consumed ? [connection.id] : []
        if (
          connectionIds.length &&
          JSON.parse(init.body as string).connectionIds
        )
          consumed = true
        return Response.json({ connectionIds })
      }
      return Response.json({
        csrf: 'csrf',
        connections: [connection],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const view = render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
    ).toBeVisible()
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    expect(router.asPath).toBe('/agents?connected=true')
    verified = true
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(screen.getAllByText('Agent connected')).toHaveLength(1)
    expect(consumed).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => url.endsWith('/completion'))
      ).toHaveLength(4)
    )
    expect(screen.getAllByText('Agent connected')).toHaveLength(1)
    view.unmount()
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
  })

  it('loads the completed connection from later pages before announcing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: ['new-connection'] })
        const body = JSON.parse(init.body as string)
        return Response.json(
          body.after
            ? {
                csrf: 'new-csrf',
                connections: [{ ...connection, id: 'new-connection' }],
                nextCursor: null
              }
            : { csrf: 'csrf', connections: [connection], nextCursor: 'next' }
        )
      })
    )
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(
      screen.getByRole('heading', { name: 'Agent connection new-conn' })
    ).toBeVisible()
  })

  it('opens setup from the banner destination in the empty state and keeps refresh available', async () => {
    await router.push('/agents#setup')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ csrf: 'csrf', connections: [], nextCursor: null })
      )
    )
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <McpOnboardingProvider
          value={{
            issuer: 'https://auth.example',
            publicUrl: null
          }}
        >
          <AgentSetup />
          <ConnectedAgents issuer="https://auth.example" />
        </McpOnboardingProvider>
      </FlagsProvider>
    )
    expect(await screen.findByRole('dialog')).toHaveAccessibleName(
      'Set up your AI agent'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText('You have no connected agents.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add an agent' })).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Refresh connections' })
    ).toBeEnabled()
    expect(router.asPath).toBe('/agents')
  })
})

describe('completion account isolation', () => {
  it('discards the list when the browser account changes during completion verification', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/completion')) {
          session.firebaseId = 'bob'
          return Response.json({ connectionIds: [connection.id] })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    try {
      render(
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Connection details changed or are unavailable'
      )
      expect(
        screen.queryByRole('heading', { name: 'Agent connection connecti' })
      ).not.toBeInTheDocument()
      expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
      session.firebaseId = 'alice'
    }
  })
})

describe('completion refresh retry', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('leaves acknowledgement to the current page effect under StrictMode', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    let acknowledgements = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion')) {
          const ids = acknowledgements ? [] : [connection.id]
          if (JSON.parse(init.body as string).connectionIds) acknowledgements++
          return Response.json({ connectionIds: ids })
        }
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    render(
      <StrictMode>
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      </StrictMode>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(acknowledgements).toBe(1)
  })

  it('keeps verified completion available when the fresh list fails, then acknowledges it on retry', async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    let listReads = 0
    let consumed = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/completion')) {
          const ids = consumed ? [] : [connection.id]
          if (JSON.parse(init.body as string).connectionIds) consumed = true
          return Response.json({ connectionIds: ids })
        }
        listReads++
        if (listReads === 2) return new Response('{}', { status: 503 })
        return Response.json({
          csrf: 'csrf',
          connections: [connection],
          nextCursor: null
        })
      })
    )
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Connection details changed or are unavailable'
    )
    expect(consumed).toBe(false)
    expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(consumed).toBe(true)
    expect(
      screen.getByRole('heading', { name: 'Agent connection connecti' })
    ).toBeVisible()
  })
})

describe('banner setup return to Home', () => {
  const attemptId = '78738afe-ed11-4af7-9a14-31b8b67aed89'

  beforeEach(async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    sessionStorage.clear()
    await router.push('/agents#setup')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    sessionStorage.clear()
  })

  function start(accountId = 'alice') {
    sessionStorage.setItem(
      'nextsteps.bannerSetup',
      JSON.stringify({ accountId, attemptId })
    )
  }
  function response({
    completed = false,
    receipt = false,
    changeAccount = false,
    firstCompletion
  }: {
    completed?: boolean
    receipt?: boolean
    changeAccount?: boolean
    firstCompletion?: Promise<Response>
  } = {}) {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      requests.push({ url, body })
      if (url.endsWith('/banner-completion')) {
        if (firstCompletion) {
          const pending = firstCompletion
          firstCompletion = undefined
          return pending
        }
        if (changeAccount) session.firebaseId = 'bob'
        return Response.json({
          completed,
          ...(completed ? { connectionId: connection.id, mode: 'edit' } : {})
        })
      }
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: receipt ? [connection.id] : [] })
      return Response.json({
        csrf: 'csrf',
        connections: [{ ...connection, mode: 'edit' }],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    return { requests, fetchMock }
  }

  it.each([
    'stock-client exchange',
    'helper verification acknowledged in another tab'
  ])(
    'returns a verified banner attempt after %s without depending on a toast receipt',
    async () => {
      start()
      const { requests } = response({ completed: true })
      const replace = vi.spyOn(router, 'replace')
      render(
        <SnackbarProvider>
          <ConnectedAgents issuer="https://auth.example" />
        </SnackbarProvider>
      )
      await waitFor(() => expect(router.asPath).toBe('/'))
      expect(replace).toHaveBeenCalledWith('/')
      expect(
        requests.find((request) => request.url.endsWith('/banner-completion'))
          ?.body
      ).toEqual({ csrf: 'csrf', attemptId })
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
      expect(screen.queryByText('Agent connected')).not.toBeInTheDocument()
      replace.mockRestore()
    }
  )

  it('checks completion when the original Admin tab resumes after approval in a separate client tab', async () => {
    start()
    response()
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    expect(router.asPath).toBe('/agents#setup')
    response({ completed: true })
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(router.asPath).toBe('/'))
  })

  it.each([
    ['initial load', 'focus'],
    ['initial load', 'visibilitychange'],
    ['refresh', 'focus'],
    ['refresh', 'visibilitychange']
  ])(
    'rechecks a queued %s resume from %s after a stale negative result',
    async (operation, event) => {
      start()
      let finish!: (result: Response) => void
      const firstCompletion = new Promise<Response>((resolve) => {
        finish = resolve
      })
      if (operation === 'refresh') response()
      const delayed =
        operation === 'initial load'
          ? response({ completed: true, firstCompletion })
          : undefined
      render(<ConnectedAgents issuer="https://auth.example" />)
      if (operation === 'refresh') {
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: 'Refresh connections' })
          ).toBeEnabled()
        )
      }
      const { requests } =
        delayed ?? response({ completed: true, firstCompletion })
      if (operation === 'refresh')
        fireEvent.click(
          screen.getByRole('button', { name: 'Refresh connections' })
        )
      await waitFor(() =>
        expect(
          requests.filter(({ url }) => url.endsWith('/banner-completion'))
        ).toHaveLength(1)
      )
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeDisabled()
      const target = event === 'focus' ? window : document
      fireEvent(target, new Event(event))
      fireEvent(target, new Event(event))
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(1)
      await act(async () => {
        finish(Response.json({ completed: false }))
      })
      await waitFor(() => expect(router.asPath).toBe('/'))
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(2)
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
    }
  )

  it.each(['changed', 'cleared'])(
    'discards a queued resume when its setup intent is %s',
    async (change) => {
      start()
      let finish!: (result: Response) => void
      const firstCompletion = new Promise<Response>((resolve) => {
        finish = resolve
      })
      const { requests } = response({ completed: true, firstCompletion })
      render(<ConnectedAgents issuer="https://auth.example" />)
      await waitFor(() =>
        expect(
          requests.some(({ url }) => url.endsWith('/banner-completion'))
        ).toBe(true)
      )
      fireEvent(window, new Event('focus'))
      if (change === 'cleared') sessionStorage.clear()
      else
        sessionStorage.setItem(
          'nextsteps.bannerSetup',
          JSON.stringify({
            accountId: 'alice',
            attemptId: '8b8899fe-823c-40af-a98c-6502e342605c'
          })
        )
      await act(async () => {
        finish(Response.json({ completed: false }))
      })
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(router.asPath).toBe('/agents#setup')
      expect(
        requests.filter(({ url }) => url.endsWith('/banner-completion'))
      ).toHaveLength(1)
    }
  )

  it('discards a queued resume when the current account changes', async () => {
    start()
    let finish!: (result: Response) => void
    const firstCompletion = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const alice = response({ completed: true, firstCompletion })
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() =>
      expect(
        alice.requests.some(({ url }) => url.endsWith('/banner-completion'))
      ).toBe(true)
    )
    fireEvent(window, new Event('focus'))
    session.ownerId = 'bob'
    session.firebaseId = 'bob'
    start('bob')
    const bob = response()
    view.rerender(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    await act(async () => {
      finish(Response.json({ completed: true }))
    })
    expect(router.asPath).toBe('/agents#setup')
    expect(
      bob.requests.filter(({ url }) => url.endsWith('/banner-completion'))
    ).toHaveLength(1)
    expect(
      JSON.parse(sessionStorage.getItem('nextsteps.bannerSetup') ?? 'null')
    ).toEqual({
      accountId: 'bob',
      attemptId
    })
  })

  it.each([
    'previous connection',
    'consent without exchange',
    'denied setup',
    'abandoned setup'
  ])(
    'stays on Connected Agents when the server cannot confirm a fresh attempt: %s',
    async () => {
      start()
      response()
      render(<ConnectedAgents issuer="https://auth.example" />)
      await screen.findByRole('heading', {
        name: 'Agent connection connecti'
      })
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Refresh connections' })
        ).toBeEnabled()
      )
      expect(router.asPath).toBe('/agents#setup')
      expect(sessionStorage.getItem('nextsteps.bannerSetup')).not.toBeNull()
    }
  )

  it('keeps direct setup and its verified toast on Connected Agents even with navigation flags', async () => {
    await router.push('/agents?connected=true&banner=true')
    const { requests } = response({ completed: true, receipt: true })
    render(
      <SnackbarProvider>
        <ConnectedAgents issuer="https://auth.example" />
      </SnackbarProvider>
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Agent connected'
    )
    expect(router.asPath).toBe('/agents?connected=true&banner=true')
    expect(
      requests.some((request) => request.url.endsWith('/banner-completion'))
    ).toBe(false)
  })

  it('does not return for another account intent', async () => {
    start('bob')
    const { requests } = response({ completed: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    expect(router.asPath).toBe('/agents#setup')
    expect(
      requests.some((request) => request.url.endsWith('/banner-completion'))
    ).toBe(false)
    expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
  })

  it('clears abandoned banner intent when someone deliberately starts setup directly', async () => {
    await router.push('/agents')
    start()
    response()
    render(
      <FlagsProvider flags={{ nextstepsMcp: true }}>
        <AgentSetup />
        <ConnectedAgents issuer="https://auth.example" />
      </FlagsProvider>
    )
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add an agent' }))
    expect(sessionStorage.getItem('nextsteps.bannerSetup')).toBeNull()
    response({ completed: true })
    fireEvent(window, new Event('focus'))
    expect(router.asPath).toBe('/agents')
  })

  it('rejects a return after Firebase changes accounts during verification', async () => {
    start()
    response({ completed: true, changeAccount: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh connections' })
      ).toBeEnabled()
    )
    expect(router.asPath).toBe('/agents#setup')
  })

  it('consumes a return once across refresh and reload', async () => {
    start()
    const first = response({ completed: true })
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await waitFor(() => expect(router.asPath).toBe('/'))
    expect(
      first.requests.filter((request) =>
        request.url.endsWith('/banner-completion')
      )
    ).toHaveLength(1)
    view.unmount()
    await router.push('/agents')
    const second = response({ completed: true })
    render(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByRole('heading', {
      name: 'Agent connection connecti'
    })
    expect(router.asPath).toBe('/agents')
    expect(
      second.requests.some((request) =>
        request.url.endsWith('/banner-completion')
      )
    ).toBe(false)
  })
})

describe('disconnect dialog', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each(['Cancel', 'Escape', 'backdrop'])(
    'dismisses with %s without sending a request and restores row focus',
    async (dismissal) => {
      const fetchMock = vi.fn(async (url: string) =>
        Response.json(
          url.endsWith('/completion')
            ? { connectionIds: [] }
            : {
                csrf: 'csrf',
                connections: [
                  { ...connection, displayName: 'My agent' },
                  { ...connection, id: 'other', displayName: 'My agent' }
                ],
                nextCursor: null
              }
        )
      )
      vi.stubGlobal('fetch', fetchMock)
      const user = userEvent.setup()
      render(<ConnectedAgents issuer="https://auth.example" />)
      const trigger = await screen.findByRole('button', {
        name: 'Disconnect connection other'
      })
      await user.click(trigger)
      const dialog = screen.getByRole('dialog', {
        name: 'Disconnect connection My agent'
      })
      expect(within(dialog).getByText('Connection: other')).toBeVisible()
      expect(within(dialog).getByText('Client: client-a')).toBeVisible()
      expect(dialog).toHaveAccessibleDescription(
        'Disconnect stops new work immediately. The change stays Pending until accepted work settles. Reversible history will be discarded. Saved journeys and successful media are kept.'
      )
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
      await user.tab()
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus()
      await user.tab()
      expect(
        within(dialog).getByRole('button', { name: 'Confirm disconnect' })
      ).toHaveFocus()
      await user.tab()
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' })
      ).toHaveFocus()
      if (dismissal === 'Cancel') await user.keyboard('{Enter}')
      if (dismissal === 'Escape') await user.keyboard('{Escape}')
      if (dismissal === 'backdrop') {
        fireEvent.mouseDown(dialog.parentElement!)
        fireEvent.click(dialog.parentElement!)
      }
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
      expect(screen.getAllByRole('heading', { name: 'My agent' })).toHaveLength(
        2
      )
      expect(
        fetchMock.mock.calls.some(([url]) => url.endsWith('/disconnect'))
      ).toBe(false)
    }
  )

  it.each([
    ['Codex', 'Codex'],
    [null, 'Agent connection connecti']
  ])('uses the default label for client name %s', async (clientName, label) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          csrf: 'csrf',
          connections: [{ ...connection, clientName }],
          nextCursor: null
        })
      )
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Disconnect connection connection-a'
      })
    )
    expect(
      screen.getByRole('dialog', { name: `Disconnect connection ${label}` })
    ).toBeVisible()
  })

  it('confirms only the selected connection when names and clients match', async () => {
    const other = {
      ...connection,
      id: 'other',
      version: 9,
      displayName: 'My agent'
    }
    const fetchMock = vi.fn(async (url: string, _init: RequestInit) => {
      if (url.endsWith('/disconnect'))
        return Response.json({ status: 'complete', version: 10 })
      return Response.json({
        csrf: 'csrf',
        connections: [{ ...connection, displayName: 'My agent' }, other],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Disconnect connection other'
      })
    )
    const dialog = screen.getByRole('dialog', {
      name: 'Disconnect connection My agent'
    })
    expect(within(dialog).getByText('Connection: other')).toBeVisible()
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith('/disconnect'))
    ).toHaveLength(0)
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm disconnect' })
    )
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    const disconnects = fetchMock.mock.calls.filter(([url]) =>
      url.endsWith('/disconnect')
    )
    expect(disconnects).toHaveLength(1)
    expect(disconnects[0][0]).toMatch(/\/other\/disconnect$/)
    expect(JSON.parse(disconnects[0][1].body as string)).toEqual({
      csrf: 'csrf',
      expectedVersion: 9,
      clientId: 'client-a'
    })
    expect(
      screen.getByRole('button', { name: 'Disconnect connection connection-a' })
    ).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Disconnect connection other' })
    ).not.toBeInTheDocument()
  })
})

describe('confirmed disconnect visibility', () => {
  beforeEach(() => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
  })

  afterEach(() => vi.unstubAllGlobals())

  it.each(['complete', 'pending', 'failure'] as const)(
    'keeps the card until the server responds and handles %s without losing other rows',
    async (outcome) => {
      let finish!: (response: Response) => void
      const fetchMock = vi.fn(async (url: string) => {
        if (url.endsWith('/disconnect'))
          return new Promise<Response>((resolve) => {
            finish = resolve
          })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        return Response.json({
          csrf: 'csrf',
          connections: [
            connection,
            { ...connection, id: 'other', status: 'expired' }
          ],
          nextCursor: null
        })
      })
      vi.stubGlobal('fetch', fetchMock)
      render(<ConnectedAgents issuer="https://auth.example" />)
      fireEvent.click(
        await screen.findByRole('button', {
          hidden: true,
          name: 'Disconnect connection connection-a'
        })
      )
      expect(
        screen.queryByRole('button', { name: /^Delete/ })
      ).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: 'Confirm disconnect' })
      )
      await waitFor(() => expect(finish).toBeDefined())
      const dialog = screen.getByRole('dialog', {
        name: 'Disconnect connection Agent connection connecti'
      })
      const confirm = within(dialog).getByRole('button', {
        name: 'Confirm disconnect'
      })
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' })
      ).toBeDisabled()
      fireEvent.click(confirm)
      fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' })
      fireEvent.mouseDown(dialog.parentElement!)
      fireEvent.click(dialog.parentElement!)
      expect(screen.getByRole('dialog')).toBe(dialog)
      expect(
        fetchMock.mock.calls.filter(([url]) => url.endsWith('/disconnect'))
      ).toHaveLength(1)
      expect(
        screen.getByRole('heading', {
          hidden: true,
          name: 'Agent connection connecti'
        })
      ).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Confirm disconnect' })
      ).toBeDisabled()
      await act(async () =>
        finish(
          outcome === 'failure'
            ? new Response('{}', { status: 503 })
            : Response.json({ status: outcome, changeId: 'change', version: 8 })
        )
      )
      expect(
        screen.getByRole('heading', {
          hidden: true,
          name: 'Agent connection other'
        })
      ).toBeVisible()
      expect(
        screen.getByRole('button', {
          hidden: true,
          name: 'Edit connection other'
        })
      ).toBeEnabled()
      if (outcome === 'complete') {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(
          screen.queryByRole('heading', {
            hidden: true,
            name: 'Agent connection connecti'
          })
        ).not.toBeInTheDocument()
      } else if (outcome === 'pending') {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByText('Change pending')).toBeVisible()
        expect(screen.getByText(/Pending: new work is blocked/)).toBeVisible()
        expect(
          screen.getByRole('button', {
            hidden: true,
            name: 'Disconnect connection connection-a'
          })
        ).toBeDisabled()
      } else {
        expect(screen.getByRole('dialog')).toBe(dialog)
        expect(
          screen.getAllByText(
            'Connection details changed or are unavailable. Refresh and review again before approving.'
          )[0]
        ).toBeVisible()
        expect(
          screen.getByRole('button', { name: 'Confirm disconnect' })
        ).toBeEnabled()
        fireEvent.click(
          screen.getByRole('button', { name: 'Confirm disconnect' })
        )
        await waitFor(() =>
          expect(
            fetchMock.mock.calls.filter(([url]) => url.endsWith('/disconnect'))
          ).toHaveLength(2)
        )
        await act(async () =>
          finish(
            Response.json({
              status: 'complete',
              changeId: 'change',
              version: 8
            })
          )
        )
        expect(
          screen.queryByRole('heading', {
            hidden: true,
            name: 'Agent connection connecti'
          })
        ).not.toBeInTheDocument()
      }
      expect(
        fetchMock.mock.calls.filter(([url]) => url.endsWith('/connections'))
      ).toHaveLength(1)
    }
  )

  it('ignores an old owner completion after the signed-in account changes', async () => {
    let finish!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/disconnect'))
          return new Promise<Response>((resolve) => {
            finish = resolve
          })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        return Response.json({
          csrf: 'csrf',
          connections: session.ownerId === 'alice' ? [connection] : [],
          nextCursor: null
        })
      })
    )
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Disconnect connection connection-a'
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    await waitFor(() => expect(finish).toBeDefined())
    session.ownerId = 'bob'
    session.firebaseId = 'bob'
    view.rerender(<ConnectedAgents issuer="https://auth.example" />)
    await screen.findByText('You have no connected agents.')
    await act(async () =>
      finish(
        Response.json({ status: 'complete', changeId: 'change', version: 8 })
      )
    )
    expect(screen.getByText('You have no connected agents.')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('independent connection actions', () => {
  beforeEach(async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    await router.push('/agents')
  })

  afterEach(() => vi.unstubAllGlobals())

  it('blocks editing a pending renewal row and discards its review after closing the dialog', async () => {
    let finishReview!: (response: Response) => void
    let finishName!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/review'))
          return new Promise<Response>((resolve) => {
            finishReview = resolve
          })
        if (url.endsWith('/name'))
          return new Promise<Response>((resolve) => {
            finishName = resolve
          })
        if (url.endsWith('/completion'))
          return Response.json({ connectionIds: [] })
        return Response.json({
          csrf: 'csrf',
          connections: [connection, { ...connection, id: 'connection-b' }],
          nextCursor: null
        })
      })
    )
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Renew', 'connection-a')
    fireEvent.click(saveButton())
    await waitFor(() => expect(finishReview).toBeDefined())
    closeEdit()
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-a' })
    ).toBeDisabled()
    await chooseEditAction('Rename', 'connection-b')
    fireEvent.change(screen.getByRole('textbox', { name: 'Connection name' }), {
      target: { value: 'Codex on PC' }
    })
    fireEvent.click(saveButton())
    await waitFor(() => expect(finishName).toBeDefined())
    await act(async () =>
      finishReview(
        Response.json({
          reviewToken: 'review-a',
          version: 7,
          previewExpiresAt: '2028-01-01',
          previousExpiresAt: connection.expiresAt
        })
      )
    )
    expect(reviewNotice()).not.toBeInTheDocument()
    await act(async () =>
      finishName(
        Response.json({ id: 'connection-b', displayName: 'Codex on PC' })
      )
    )
    expect(
      await screen.findByRole('heading', { name: 'Codex on PC' })
    ).toBeVisible()
    expect(reviewNotice()).not.toBeInTheDocument()
  })

  it('keeps B usable while A reviews and does not replace B confirmation with A review', async () => {
    let finishReview!: (response: Response) => void
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/review'))
        return new Promise<Response>((resolve) => {
          finishReview = resolve
        })
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: [] })
      return Response.json({
        csrf: 'csrf',
        connections: [connection, { ...connection, id: 'connection-b' }],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedAgents issuer="https://auth.example" />)
    await chooseEditAction('Renew', 'connection-a')
    fireEvent.click(saveButton())
    await waitFor(() => expect(finishReview).toBeDefined())
    closeEdit()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Disconnect connection connection-b'
      })
    ).toBeEnabled()
    fireEvent.click(
      screen.getByRole('button', {
        hidden: true,
        name: 'Disconnect connection connection-b'
      })
    )
    await act(async () =>
      finishReview(
        Response.json({
          reviewToken: 'review-a',
          version: 7,
          previewExpiresAt: '2028-01-01',
          previousExpiresAt: connection.expiresAt
        })
      )
    )
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(reviewNotice()).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).toBeEnabled()
  })
})

describe('connection mutation reconciliation', () => {
  interface PendingResponse {
    path: string
    body: Record<string, unknown>
    respond: (response: Response) => void
    taken?: boolean
  }
  const second = { ...connection, id: 'connection-b', clientId: 'client-b' }
  let requests: PendingResponse[]

  beforeEach(async () => {
    session.ownerId = 'alice'
    session.firebaseId = 'alice'
    authStateReady.mockResolvedValue(undefined)
    await router.push('/agents')
    requests = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        const path = url.replace('/api/agent-oauth/connections', '')
        if (path === '/completion')
          return Promise.resolve(Response.json({ connectionIds: [] }))
        return new Promise<Response>((respond) => {
          requests.push({
            path,
            body: JSON.parse(init.body as string) as Record<string, unknown>,
            respond
          })
        })
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  async function next(path: string): Promise<PendingResponse> {
    await waitFor(() =>
      expect(
        requests.some((request) => request.path === path && !request.taken)
      ).toBe(true)
    )
    const request = requests.find(
      (request) => request.path === path && !request.taken
    )!
    request.taken = true
    return request
  }
  async function reply(
    request: PendingResponse,
    body: unknown,
    status = 200
  ): Promise<void> {
    await act(async () => request.respond(Response.json(body, { status })))
  }
  async function page(
    request: PendingResponse,
    connections: AgentConnection[] = [connection, second],
    nextCursor: string | null = null
  ): Promise<void> {
    await reply(request, { csrf: 'csrf', connections, nextCursor })
  }
  async function mount(nextCursor: string | null = null) {
    const view = render(<ConnectedAgents issuer="https://auth.example" />)
    await page(
      await next(''),
      nextCursor ? [connection] : [connection, second],
      nextCursor
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          hidden: true,
          name: 'Refresh connections'
        })
      ).toBeEnabled()
    )
    return view
  }
  function choose(action: 'Disconnect' | 'Renew', id: string): void {
    if (action === 'Renew') {
      fireEvent.click(
        screen.getByRole('button', {
          hidden: true,
          name: `Edit connection ${id}`
        })
      )
      selectEditOption('Renew for', 'One week')
      return
    }
    fireEvent.click(
      screen.getByRole('button', {
        hidden: true,
        name: `${action} connection ${id}`
      })
    )
  }
  async function disconnect(id: string): Promise<PendingResponse> {
    choose('Disconnect', id)
    const confirm = screen.getByRole('button', { name: 'Confirm disconnect' })
    act(() => {
      fireEvent.click(confirm)
      fireEvent.click(confirm)
    })
    return next(`/${id}/disconnect`)
  }
  async function renew(id: string): Promise<PendingResponse> {
    choose('Renew', id)
    fireEvent.click(saveButton())
    await reply(await next(`/${id}/review`), {
      reviewToken: `review-${id}`,
      version: 7,
      previewExpiresAt: '2028-01-01',
      previousExpiresAt: connection.expiresAt
    })
    fireEvent.click(saveButton())
    return next(`/${id}/approve`)
  }

  it('replaces renewal guidance and expiry with the refreshed connection after reconnecting', async () => {
    await mount()
    const approval = await renew(connection.id)
    await reply(approval, { version: 8, expiresAt: '2028-01-01' })
    await page(await next(''), [
      {
        ...connection,
        version: 8,
        expiresAt: '2028-01-01',
        status: 'pending',
        credentialsPending: true
      },
      second
    ])
    expect(screen.getByText(/Connection renewed until/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await page(await next(''), [
      { ...connection, version: 9, expiresAt: '2028-02-01' },
      second
    ])
    expect(
      screen.getByText(`Expires at ${formatConnectionExpiry('2028-02-01')}`)
    ).toBeVisible()
    expect(
      screen.queryByText(/Connection renewed until/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Reconnect from your agent/)
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-b' })
    ).toBeEnabled()
  })

  it('preserves the renewed expiry and reconnect guidance after a later row request fails', async () => {
    await mount()
    await reply(await renew(connection.id), {
      version: 8,
      expiresAt: '2028-01-01'
    })
    await page(await next(''), [
      {
        ...connection,
        version: 8,
        expiresAt: '2028-01-01',
        status: 'pending',
        credentialsPending: true
      },
      second
    ])
    await reply(await disconnect(connection.id), {}, 503)
    closeEdit()
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { hidden: true })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(screen.getByText(/Connection renewed until/)).toHaveTextContent(
      `Connection renewed until ${formatConnectionExpiry('2028-01-01')}. Reconnect from your agent and choose this renewed connection to get new credentials.`
    )
    expect(
      screen.getByText(`Expires at ${formatConnectionExpiry('2028-01-01')}`)
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-b' })
    ).toBeEnabled()
  })

  it.each([
    { status: 'active', credentialsPending: false, expiresAt: '2028-01-01' },
    { status: 'pending', credentialsPending: true, expiresAt: '2028-02-01' },
    { status: 'expired', credentialsPending: true, expiresAt: '2028-01-01' },
    {
      status: 'disconnected',
      credentialsPending: true,
      expiresAt: '2028-01-01'
    }
  ] as const)(
    'does not show renewal guidance that contradicts the reconciled row %j',
    async (authoritative) => {
      await mount()
      const approval = await renew(connection.id)
      await reply(approval, { version: 8, expiresAt: '2028-01-01' })
      await page(await next(''), [
        { ...connection, ...authoritative, version: 8 },
        second
      ])
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(
        screen.queryByText(/Connection renewed until/)
      ).not.toBeInTheDocument()
      expect(
        screen.getByText(
          `${authoritative.status === 'expired' ? 'Expired at' : 'Expires at'} ${formatConnectionExpiry(authoritative.expiresAt)}`
        )
      ).toBeVisible()
    }
  )

  it.each([6, 7, 8])(
    'clears an error after refresh retry only when version %i replaces the row',
    async (version) => {
      await mount()
      await reply(await renew(connection.id), {}, 503)
      closeEdit()
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { hidden: true })
        ).not.toBeInTheDocument()
      )
      expect(
        screen.getByText(/Connection details changed or are unavailable/)
      ).toBeVisible()
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await reply(await next(''), {}, 503)
      expect(
        screen.getAllByText(/Connection details changed or are unavailable/)
      ).toHaveLength(2)
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await page(await next(''), [{ ...connection, version }, second])
      const notice = screen.queryByText(
        /Connection details changed or are unavailable/
      )
      if (version < connection.version) expect(notice).toBeVisible()
      else expect(notice).not.toBeInTheDocument()
      expect(
        screen.queryAllByText(/Connection details changed or are unavailable/)
      ).toHaveLength(version < connection.version ? 1 : 0)
      expect(
        screen.getByRole('button', { name: 'Edit connection connection-b' })
      ).toBeEnabled()
    }
  )

  it.each(['renewal', 'error'] as const)(
    'preserves a newer %s notice when an older refresh finishes',
    async (outcome) => {
      await mount()
      const approval = await renew(connection.id)
      fireEvent.click(
        screen.getByRole('button', {
          hidden: true,
          name: 'Refresh connections'
        })
      )
      const staleRefresh = await next('')
      if (outcome === 'error') {
        await reply(approval, {}, 503)
      } else {
        await reply(approval, { version: 8, expiresAt: '2028-01-01' })
        await page(await next(''), [
          {
            ...connection,
            version: 8,
            expiresAt: '2028-01-01',
            status: 'pending',
            credentialsPending: true
          },
          second
        ])
      }
      await page(staleRefresh)
      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { hidden: true })
        ).not.toBeInTheDocument()
      )
      expect(
        screen.getByText(
          outcome === 'error'
            ? /Connection details changed or are unavailable/
            : /Connection renewed until/
        )
      ).toBeVisible()
      if (outcome === 'renewal')
        expect(
          screen.getByText(`Expires at ${formatConnectionExpiry('2028-01-01')}`)
        ).toBeVisible()
    }
  )

  it('preserves another page error and renewal notice while reconciling and appending unrelated rows', async () => {
    await mount('cursor-a')
    await reply(await renew(connection.id), {}, 503)
    closeEdit()
    fireEvent.click(
      screen.getByRole('button', { name: 'Load more connections' })
    )
    await page(await next(''), [second], 'cursor-b')
    await reply(await renew(second.id), { version: 8, expiresAt: '2028-01-01' })
    await page(await next(''), [connection], 'cursor-a')
    await page(
      await next(''),
      [
        {
          ...second,
          version: 8,
          expiresAt: '2028-01-01',
          status: 'pending',
          credentialsPending: true
        }
      ],
      'cursor-b'
    )
    expect(
      screen.getByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(screen.getByText(/Connection renewed until/)).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Load more connections' })
    )
    const lastPage = await next('')
    expect(lastPage.body).toEqual({ after: 'cursor-b' })
    await page(lastPage, [{ ...connection, id: 'connection-c' }])
    expect(
      screen.getByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(screen.getByText(/Connection renewed until/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-c' })
    ).toBeEnabled()
  })

  it('gives each summary one controlled region and toggles multiple rows by keyboard', async () => {
    await mount()
    const user = userEvent.setup()
    const summaries = screen.getAllByRole('button', {
      name: 'Connection details'
    })
    expect(summaries).toHaveLength(2)
    for (const summary of summaries) {
      const targets = document.querySelectorAll(
        `[id="${summary.getAttribute('aria-controls')}"]`
      )
      expect(targets).toHaveLength(1)
      expect(targets[0]).toHaveAttribute('role', 'region')
      expect(targets[0]).toHaveAttribute('aria-labelledby', summary.id)
      expect(summary).toHaveAttribute('aria-expanded', 'false')
    }
    summaries[0].focus()
    await user.keyboard('{Enter}')
    expect(summaries[0]).toHaveAttribute('aria-expanded', 'true')
    expect(summaries[1]).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard(' ')
    expect(summaries[0]).toHaveAttribute('aria-expanded', 'false')
    summaries[1].focus()
    await user.keyboard(' ')
    expect(summaries[1]).toHaveAttribute('aria-expanded', 'true')
    expect(summaries[0]).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{Enter}')
    expect(summaries[1]).toHaveAttribute('aria-expanded', 'false')
  })

  it.each(['Disconnect', 'Renew', 'Change access'] as const)(
    'disables every affected control through delayed %s, failure, retry and settlement',
    async (action) => {
      await mount()
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      function expectCardActions(disabled: boolean): void {
        for (const name of [
          'Edit connection connection-a',
          'Disconnect connection connection-a'
        ]) {
          const button = screen.getByLabelText(name, { selector: 'button' })
          if (disabled) expect(button).toBeDisabled()
          else expect(button).toBeEnabled()
        }
        expect(
          screen.getByLabelText('Disconnect connection connection-b', {
            selector: 'button'
          })
        ).toBeEnabled()
      }
      async function start(): Promise<PendingResponse> {
        if (action === 'Disconnect') return disconnect(connection.id)
        if (action === 'Renew') {
          choose('Renew', connection.id)
          fireEvent.click(saveButton())
          const reviewRequest = await next('/connection-a/review')
          expectCardActions(true)
          expect(
            screen.getByRole('combobox', { name: 'Renew for' })
          ).toHaveAttribute('aria-disabled', 'true')
          expect(saveButton()).toBeDisabled()
          await reply(reviewRequest, {
            reviewToken: 'renew-a',
            version: 7,
            previewExpiresAt: '2028-01-01',
            previousExpiresAt: connection.expiresAt
          })
          fireEvent.click(saveButton())
          return next('/connection-a/approve')
        }
        await chooseEditAction('Change access', 'connection-a')
        const options = await next('/connection-a/access-options')
        expect(
          screen.getByRole('combobox', { name: 'Access' })
        ).toHaveAttribute('aria-disabled', 'true')
        await reply(options, { journeys: connection.journeys })
        selectEditOption('Access', 'View and edit drafts')
        fireEvent.click(saveButton())
        const reviewRequest = await next('/connection-a/access-review')
        expectCardActions(true)
        expect(
          screen.getByRole('combobox', { name: 'Access' })
        ).toHaveAttribute('aria-disabled', 'true')
        expect(saveButton()).toBeDisabled()
        await reply(reviewRequest, {
          reviewToken: 'access-a',
          version: 7,
          mode: 'view',
          journeys: connection.journeys,
          expiresAt: connection.expiresAt
        })
        fireEvent.click(saveButton())
        return next('/connection-a/access-approve')
      }
      const failed = await start()
      expectCardActions(true)
      const approvalName =
        action === 'Disconnect' ? 'Confirm disconnect' : 'Save'
      const approval = screen.getByRole('button', { name: approvalName })
      expect(approval).toBeDisabled()
      if (action === 'Disconnect')
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
      else
        expect(
          screen.getByRole('textbox', { name: 'Connection name' })
        ).toBeDisabled()
      const requestCount = requests.length
      await act(async () => {
        await user.click(approval)
        approval.focus()
        await user.keyboard('{Enter} ')
        await user.click(
          screen.getByLabelText('Disconnect connection connection-a', {
            selector: 'button'
          })
        )
      })
      expect(requests).toHaveLength(requestCount)
      await reply(failed, {}, 503)
      expectCardActions(false)
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      const retry = await start()
      expectCardActions(true)
      await reply(retry, {
        version: 8,
        status: 'pending',
        expiresAt: '2028-01-01'
      })
      const reconciliation = await next('')
      expectCardActions(true)
      expect(screen.getByRole('button', { name: approvalName })).toBeDisabled()
      await page(reconciliation, [
        {
          ...connection,
          version: 8,
          status: 'pending',
          change: { id: 'change-a', kind: action, status: 'pending' }
        },
        second
      ])
      expectCardActions(true)
      expect(
        screen.queryByRole('button', { name: approvalName })
      ).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: 'Refresh connections' })
      )
      await page(await next(''), [
        {
          ...connection,
          version: 9,
          status: action === 'Disconnect' ? 'disconnected' : 'active',
          change: { id: 'change-a', kind: action, status: 'complete' }
        },
        second
      ])
      expectCardActions(action === 'Disconnect')
      expect(screen.getByText('Change complete')).toBeVisible()
    }
  )

  it('holds only A through disconnect and reconciliation, prevents duplicate sends, and preserves B confirmation', async () => {
    await mount()
    const a = await disconnect(connection.id)
    expect(a.body).toEqual({
      csrf: 'csrf',
      expectedVersion: 7,
      clientId: 'client-a'
    })
    expect(requests.filter(({ path }) => path === a.path)).toHaveLength(1)
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Disconnect connection connection-b'
      })
    ).toBeEnabled()
    choose('Disconnect', second.id)
    await reply(a, { status: 'complete' })
    const reconciliation = await next('')
    expect(
      screen.getByRole('button', { hidden: true, name: 'Refresh connections' })
    ).toBeEnabled()
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(
      screen
        .getByRole('button', {
          hidden: true,
          name: 'Edit connection connection-a'
        })
        .closest('[aria-busy]')
    ).toHaveAttribute('aria-busy', 'true')
    await page(reconciliation, [
      { ...connection, version: 8, status: 'disconnected' },
      second
    ])
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(
      screen
        .getByRole('button', {
          hidden: true,
          name: 'Edit connection connection-a'
        })
        .closest('[aria-busy]')
    ).toHaveAttribute('aria-busy', 'false')
  })

  it('cannot clear B pending state when A finishes, or replace B authoritative state with A older snapshot', async () => {
    await mount()
    const a = await disconnect(connection.id)
    const b = await disconnect(second.id)
    await reply(a, { status: 'complete' })
    await page(await next(''), [
      { ...connection, version: 8, status: 'disconnected' },
      second
    ])
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeDisabled()
    expect(
      screen
        .getByRole('button', {
          hidden: true,
          name: 'Edit connection connection-b'
        })
        .closest('[aria-busy]')
    ).toHaveAttribute('aria-busy', 'true')
    await reply(b, { status: 'complete' })
    await page(await next(''), [
      connection,
      { ...second, version: 8, status: 'disconnected' }
    ])
    expect(screen.getAllByText('Disconnected')).toHaveLength(2)
    expect(
      screen.queryByRole('button', { name: 'Confirm disconnect' })
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { hidden: true, name: 'Refresh connections' })
    )
    await page(await next(''), [
      { ...connection, version: 8, status: 'disconnected' },
      { ...second, version: 8, status: 'disconnected' }
    ])
    expect(screen.getAllByText('Disconnected')).toHaveLength(2)
  })

  it('discards stale B data when B renewal reconciles before A disconnect', async () => {
    await mount()
    const a = await disconnect(connection.id)
    const b = await renew(second.id)
    await reply(b, { expiresAt: '2028-02-01' })
    await page(await next(''), [
      connection,
      { ...second, version: 9, expiresAt: '2028-02-01' }
    ])
    await reply(a, { status: 'complete' })
    await page(await next(''), [
      { ...connection, version: 8, status: 'disconnected' },
      second
    ])
    expect(
      screen.getByText(`Expires at ${formatConnectionExpiry('2028-02-01')}`)
    ).toBeVisible()
    choose('Renew', second.id)
    fireEvent.click(saveButton())
    expect((await next(`/${second.id}/review`)).body.expectedVersion).toBe(9)
  })

  it('keeps a failed renewal error on A while B remains usable, and allows A to review and retry', async () => {
    await mount()
    const a = await renew(connection.id)
    expect(
      screen.getByLabelText('Disconnect connection connection-b', {
        selector: 'button'
      })
    ).toBeEnabled()
    await reply(a, {}, 503)
    expect(screen.getByText(/Could not save connection changes/)).toBeVisible()
    closeEdit()
    choose('Disconnect', second.id)
    expect(
      screen.getByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).toBeEnabled()
    const retry = await renew(connection.id)
    expect(requests.filter(({ path }) => path === a.path)).toHaveLength(2)
    expect(
      screen.queryByText(/Could not save connection changes/)
    ).not.toBeInTheDocument()
    await reply(retry, { expiresAt: '2028-03-01' })
    await page(await next(''), [
      { ...connection, version: 8, expiresAt: '2028-03-01' },
      second
    ])
    expect(
      screen.getByText(`Expires at ${formatConnectionExpiry('2028-03-01')}`)
    ).toBeVisible()
  })

  it('preserves the loaded pages and next cursor while silently reconciling a later row', async () => {
    await mount('cursor-a')
    fireEvent.click(
      screen.getByRole('button', { name: 'Load more connections' })
    )
    const more = await next('')
    expect(more.body).toEqual({ after: 'cursor-a' })
    await page(more, [second], 'cursor-b')
    const b = await disconnect(second.id)
    await reply(b, { status: 'pending' })
    await page(await next(''), [connection], 'cursor-a')
    const later = await next('')
    expect(later.body).toEqual({ after: 'cursor-a' })
    await page(
      later,
      [
        {
          ...second,
          version: 8,
          status: 'pending',
          change: { id: 'change-b', kind: 'disconnect', status: 'pending' }
        }
      ],
      'cursor-b'
    )
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-a' })
    ).toBeVisible()
    expect(screen.getByText(/Pending: new work is blocked/)).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Load more connections' })
    )
    const last = await next('')
    expect(last.body).toEqual({ after: 'cursor-b' })
    await page(last, [{ ...connection, id: 'connection-c' }])
    expect(
      screen.getAllByRole('heading', { name: /^Agent connection / })
    ).toHaveLength(3)
  })

  it('keeps the list on reconciliation failure and permits disconnect retry after the error settles', async () => {
    await mount()
    const a = await disconnect(connection.id)
    await reply(a, { status: 'complete' })
    await reply(await next(''), {}, 503)
    expect(
      screen.getByText(/Connection details changed or are unavailable/)
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Confirm disconnect' })
    ).toBeEnabled()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-b'
      })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    await reply(await next(a.path), { status: 'complete' })
    await page(await next(''), [
      { ...connection, version: 8, status: 'disconnected' },
      second
    ])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not resurrect a removed row when a full refresh started before reconciliation finishes', async () => {
    await mount()
    const a = await disconnect(connection.id)
    fireEvent.click(
      screen.getByRole('button', { hidden: true, name: 'Refresh connections' })
    )
    const staleRefresh = await next('')
    await reply(a, { status: 'complete' })
    await page(await next(''), [second])
    expect(
      screen.queryByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).not.toBeInTheDocument()
    await page(staleRefresh)
    expect(
      screen.queryByRole('button', {
        hidden: true,
        name: 'Edit connection connection-a'
      })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'Edit connection connection-b'
      })
    ).toBeVisible()
  })

  it('keeps A locked while access approval reconciles, then lets B renew', async () => {
    await mount()
    await chooseEditAction('Change access', 'connection-a')
    await reply(await next('/connection-a/access-options'), {
      journeys: [{ id: 'a', title: 'Selected A' }]
    })
    selectEditOption('Access', 'View and edit drafts')
    fireEvent.click(saveButton())
    await reply(await next('/connection-a/access-review'), {
      reviewToken: 'access-a',
      version: 7,
      mode: 'view',
      journeys: connection.journeys,
      expiresAt: connection.expiresAt
    })
    fireEvent.click(saveButton())
    const approval = await next('/connection-a/access-approve')
    expect(approval.body).toEqual({
      csrf: 'csrf',
      clientId: 'client-a',
      expectedVersion: 7,
      reviewToken: 'access-a'
    })
    await reply(approval, { version: 8, status: 'pending' })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await page(await next(''), [
      { ...connection, version: 8, status: 'pending' },
      second
    ])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      screen.getByLabelText('Edit connection connection-a', {
        selector: 'button'
      })
    ).toBeDisabled()
    choose('Renew', second.id)
    fireEvent.click(saveButton())
    const review = await next('/connection-b/review')
    await reply(review, {
      reviewToken: 'renew-b',
      version: 7,
      previewExpiresAt: '2028-01-01',
      previousExpiresAt: second.expiresAt
    })
    expect(saveButton()).toBeEnabled()
    expect(
      screen.getByLabelText('Edit connection connection-b', {
        selector: 'button'
      })
    ).toBeEnabled()
  })

  it('preserves the management cookie and B review binding during silent reconciliation', async () => {
    let cookie = ''
    let cookieNumber = 0
    let reviewCookie = ''
    let disconnected = false
    let renewed = false
    let finish!: (response: Response) => void
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      if (url.endsWith('/completion'))
        return Response.json({ connectionIds: [] })
      if (url.endsWith('/connection-a/disconnect')) {
        const response = await new Promise<Response>((resolve) => {
          finish = resolve
        })
        disconnected = true
        return response
      }
      if (url.endsWith('/connection-b/review')) {
        reviewCookie = cookie
        return Response.json({
          reviewToken: 'bound-to-cookie',
          version: 7,
          previewExpiresAt: '2028-05-01',
          previousExpiresAt: second.expiresAt
        })
      }
      if (url.endsWith('/connection-b/approve')) {
        if (body.csrf !== cookie || reviewCookie !== cookie)
          return Response.json({}, { status: 403 })
        renewed = true
        return Response.json({ version: 8, expiresAt: '2028-05-01' })
      }
      if (url.endsWith('/access-options'))
        return Response.json({ journeys: second.journeys })
      // Model the browser accepting Set-Cookie only on credentialed list reads.
      if (init.credentials !== 'omit') cookie = `session-${++cookieNumber}`
      return Response.json({
        csrf: init.credentials === 'omit' ? 'unused-read-session' : cookie,
        connections: [
          {
            ...connection,
            version: disconnected ? 8 : 7,
            status: disconnected ? 'disconnected' : 'active'
          },
          {
            ...second,
            version: renewed ? 8 : 7,
            expiresAt: renewed ? '2028-05-01' : second.expiresAt
          }
        ],
        nextCursor: null
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedAgents issuer="https://auth.example" />)
    fireEvent.click(
      await screen.findByRole('button', {
        hidden: true,
        name: 'Disconnect connection connection-a'
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }))
    await waitFor(() => expect(finish).toBeDefined())
    choose('Renew', second.id)
    fireEvent.click(saveButton())
    await findReviewedSave()
    await act(async () =>
      finish(Response.json({ version: 8, status: 'complete' }))
    )
    expect(cookieNumber).toBe(1)
    fireEvent.click(saveButton())
    expect(
      await screen.findByText(
        `Expires at ${formatConnectionExpiry('2028-05-01')}`
      )
    ).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent-oauth/connections',
      expect.objectContaining({
        credentials: 'omit',
        headers: expect.objectContaining({
          Authorization: 'Bearer session-token'
        })
      })
    )
    expect(cookieNumber).toBe(1)
  })

  it('rejects reconciliation older than the server mutation version and recovers on refresh', async () => {
    await mount()
    const a = await renew(connection.id)
    await reply(a, { version: 9, expiresAt: '2028-04-01' })
    await page(await next(''), [
      { ...connection, version: 8, expiresAt: '2028-03-01' },
      second
    ])
    expect(
      screen.getByText(
        /Changes were saved, but the connection details could not be refreshed/
      )
    ).toBeVisible()
    expect(
      screen.queryByText(`Expires at ${formatConnectionExpiry('2028-03-01')}`)
    ).not.toBeInTheDocument()
    closeEdit()
    expect(
      screen.getByRole('button', { name: 'Edit connection connection-a' })
    ).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh connections' }))
    await page(await next(''), [
      { ...connection, version: 9, expiresAt: '2028-04-01' },
      second
    ])
    expect(
      screen.getByText(`Expires at ${formatConnectionExpiry('2028-04-01')}`)
    ).toBeVisible()
    choose('Renew', connection.id)
    fireEvent.click(saveButton())
    expect((await next('/connection-a/review')).body.expectedVersion).toBe(9)
  })

  it.each(['mutation', 'reconciliation'])(
    'discards an old account %s response without clearing the new account pending row',
    async (phase) => {
      const view = await mount()
      let old = await disconnect(connection.id)
      if (phase === 'reconciliation') {
        await reply(old, { status: 'complete' })
        old = await next('')
      }
      session.ownerId = 'bob'
      session.firebaseId = 'bob'
      view.rerender(<ConnectedAgents issuer="https://auth.example" />)
      await page(await next(''))
      choose('Renew', connection.id)
      fireEvent.click(saveButton())
      const currentReview = await next(`/${connection.id}/review`)
      await reply(old, {}, 503)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(saveButton()).toBeDisabled()
      await reply(currentReview, {
        reviewToken: 'bob',
        version: 7,
        previewExpiresAt: '2028-01-01',
        previousExpiresAt: connection.expiresAt
      })
      expect(saveButton()).toBeEnabled()
    }
  )

  it.each(['approval', 'reconciliation'])(
    'discards a successful old account renewal %s without changing the new account row or review',
    async (phase) => {
      const view = await mount()
      let old = await renew(connection.id)
      if (phase === 'reconciliation') {
        await reply(old, { version: 8, expiresAt: '2028-01-01' })
        old = await next('')
      }
      session.ownerId = 'bob'
      session.firebaseId = 'bob'
      view.rerender(<ConnectedAgents issuer="https://auth.example" />)
      await page(await next(''), [
        {
          ...connection,
          displayName: 'Bob connection',
          expiresAt: '2029-01-01'
        },
        second
      ])
      choose('Renew', connection.id)
      fireEvent.click(saveButton())
      const currentReview = await next(`/${connection.id}/review`)
      const requestCount = requests.length
      await reply(
        old,
        phase === 'approval'
          ? { version: 8, expiresAt: '2028-01-01' }
          : {
              csrf: 'alice-csrf',
              connections: [
                {
                  ...connection,
                  version: 8,
                  expiresAt: '2028-01-01',
                  status: 'pending',
                  credentialsPending: true
                }
              ],
              nextCursor: null
            }
      )
      expect(requests).toHaveLength(requestCount)
      expect(
        screen.getByRole('heading', { name: 'Bob connection', hidden: true })
      ).toBeInTheDocument()
      expect(
        screen.getByText(`Expires at ${formatConnectionExpiry('2029-01-01')}`)
      ).toBeInTheDocument()
      expect(
        screen.queryByText(/Connection renewed until/)
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(saveButton()).toBeDisabled()
      await reply(currentReview, {
        reviewToken: 'bob',
        version: 7,
        previewExpiresAt: '2029-01-08',
        previousExpiresAt: '2029-01-01'
      })
      expect(saveButton()).toBeEnabled()
    }
  )

  it.each(['mutation', 'reconciliation'])(
    'discards a late %s response after a page transition',
    async (phase) => {
      await mount()
      let old = await renew(connection.id)
      if (phase === 'reconciliation') {
        await reply(old, { expiresAt: '2028-01-01' })
        old = await next('')
      }
      await act(async () => {
        await router.push('/elsewhere')
      })
      const count = requests.length
      await reply(old, {
        csrf: 'csrf',
        connections: [{ ...connection, expiresAt: '2028-01-01' }],
        nextCursor: null
      })
      expect(requests).toHaveLength(count)
      expect(
        screen.queryByText(`Expires at ${formatConnectionExpiry('2028-01-01')}`)
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText(/Connection renewed until/)
      ).not.toBeInTheDocument()
    }
  )
})
