'use client'

import { ReactNode, useEffect, useState } from 'react'

type Protocol = 'rest' | 'mcp'
type Operation = 'search' | 'get' | 'children' | 'languages' | 'tools'

interface Inputs {
  language: string
  query: string
  collection: string
  videoId: string
  cursor: string
  apiKey: string
}

interface PreparedRequest {
  method: 'GET' | 'POST'
  path: string
  headers: Record<string, string>
  body?: string
}

interface Result {
  status: number
  ms: number
  rateLimit: Array<[string, string]>
  body: string
  embedUrl: string | null
}

const RATE_LIMIT_HEADERS = [
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'ratelimit-policy',
  'retry-after'
]

const EXAMPLES: Array<
  { label: string; operation: Operation } & Partial<Inputs>
> = [
  {
    label: 'Search "jesus" in es',
    operation: 'search',
    language: 'es',
    query: 'jesus',
    collection: ''
  },
  {
    label: 'All LUMO in fr',
    operation: 'search',
    language: 'fr',
    query: '',
    collection: 'LUMO'
  },
  {
    label: 'Get Birth of Jesus, es',
    operation: 'get',
    videoId: '1_jf6102-0-0',
    language: 'es'
  },
  {
    label: 'Get JESUS, no language (en)',
    operation: 'get',
    videoId: '1_jf-0-0',
    language: ''
  },
  {
    label: 'JESUS children, page 2',
    operation: 'children',
    videoId: '1_jf-0-0',
    language: 'es',
    cursor: '20'
  },
  {
    label: 'Get LUMO Matthew (collection)',
    operation: 'get',
    videoId: 'GOMattCollection',
    language: 'en'
  },
  {
    label: 'Get Magdalena, ko',
    operation: 'get',
    videoId: '1_wl60-0-0',
    language: 'ko'
  },
  {
    label: 'Not offered: zh-hans',
    operation: 'get',
    videoId: '1_jf6102-0-0',
    language: 'zh-hans'
  },
  {
    label: 'Not found: outside the set',
    operation: 'get',
    videoId: '1_cl-0-0',
    language: 'en'
  }
]

function prepare(
  protocol: Protocol,
  operation: Operation,
  inputs: Inputs
): PreparedRequest {
  const keyHeader: Record<string, string> =
    inputs.apiKey === '' ? {} : { 'x-api-key': inputs.apiKey }
  const languageParam =
    inputs.language === ''
      ? ''
      : `?language=${encodeURIComponent(inputs.language)}`
  if (protocol === 'rest') {
    if (operation === 'languages') {
      return { method: 'GET', path: '/agents/v1/languages', headers: keyHeader }
    }
    if (operation === 'get') {
      return {
        method: 'GET',
        path: `/agents/v1/videos/${encodeURIComponent(inputs.videoId)}${languageParam}`,
        headers: keyHeader
      }
    }
    if (operation === 'children') {
      const params = new URLSearchParams()
      if (inputs.language !== '') params.set('language', inputs.language)
      if (inputs.cursor !== '') params.set('cursor', inputs.cursor)
      const query = params.toString()
      return {
        method: 'GET',
        path: `/agents/v1/videos/${encodeURIComponent(inputs.videoId)}/children${query === '' ? '' : `?${query}`}`,
        headers: keyHeader
      }
    }
    const params = new URLSearchParams()
    if (inputs.language !== '') params.set('language', inputs.language)
    if (inputs.query !== '') params.set('q', inputs.query)
    if (inputs.collection !== '') params.set('collection', inputs.collection)
    return {
      method: 'GET',
      path: `/agents/v1/search?${params.toString()}`,
      headers: keyHeader
    }
  }
  const languageArgument: Record<string, string> =
    inputs.language === '' ? {} : { language: inputs.language }
  const searchArguments: Record<string, string> = { ...languageArgument }
  if (inputs.query !== '') searchArguments.query = inputs.query
  if (inputs.collection !== '') searchArguments.collection = inputs.collection
  const message =
    operation === 'tools'
      ? { jsonrpc: '2.0', id: 1, method: 'tools/list' }
      : {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params:
            operation === 'get'
              ? {
                  name: 'get',
                  arguments: { id: inputs.videoId, ...languageArgument }
                }
              : operation === 'children'
                ? {
                    name: 'children',
                    arguments: {
                      id: inputs.videoId,
                      ...languageArgument,
                      ...(inputs.cursor === '' ? {} : { cursor: inputs.cursor })
                    }
                  }
                : { name: 'search', arguments: searchArguments }
        }
  return {
    method: 'POST',
    path: '/agents/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...keyHeader
    },
    body: JSON.stringify(message, null, 2)
  }
}

function toCurl(request: PreparedRequest, origin: string): string {
  const parts = [`curl -i${request.method === 'POST' ? ' -X POST' : ''}`]
  parts.push(`'${origin}${request.path}'`)
  for (const [name, value] of Object.entries(request.headers)) {
    parts.push(`-H '${name}: ${value}'`)
  }
  if (request.body != null) {
    parts.push(`-d '${JSON.stringify(JSON.parse(request.body))}'`)
  }
  return parts.join(' \\\n  ')
}

function parseBody(
  protocol: Protocol,
  text: string
): { pretty: string; embedUrl: string | null } {
  try {
    const json = JSON.parse(text) as {
      media?: { embed?: { url?: string } } | null
      result?: { content?: Array<{ type: string; text?: string }> }
    }
    const inner = json.result?.content?.[0]?.text
    if (protocol === 'mcp' && inner != null) {
      const payload = JSON.parse(inner) as {
        media?: { embed?: { url?: string } } | null
      }
      return {
        pretty: JSON.stringify(
          {
            ...json,
            result: {
              ...json.result,
              content: [{ type: 'text', text: payload }]
            }
          },
          null,
          2
        ),
        embedUrl: payload.media?.embed?.url ?? null
      }
    }
    return {
      pretty: JSON.stringify(json, null, 2),
      embedUrl: json.media?.embed?.url ?? null
    }
  } catch {
    return { pretty: text, embedUrl: null }
  }
}

function Tab({
  active,
  onClick,
  children
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 text-sm font-semibold ${
        active ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-200'
      }`}
    >
      {children}
    </button>
  )
}

function Field({
  label,
  value,
  onChange,
  placeholder
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
}): ReactNode {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-stone-500">
      {label}
      <input
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-stone-300 px-3 py-2 font-mono text-sm text-stone-900"
      />
    </label>
  )
}

function Panel({
  title,
  aside,
  children
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}): ReactNode {
  return (
    <section className="min-w-0 rounded-lg border border-stone-200 bg-white">
      <header className="flex items-center justify-between gap-2 border-b border-stone-200 px-4 py-2">
        <h2 className="text-xs font-bold tracking-wider text-stone-500 uppercase">
          {title}
        </h2>
        {aside}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function Playground(): ReactNode {
  const [origin, setOrigin] = useState('')
  const [protocol, setProtocol] = useState<Protocol>('rest')
  const [operation, setOperation] = useState<Operation>('search')
  const [inputs, setInputs] = useState<Inputs>({
    language: 'es',
    query: 'jesus',
    collection: '',
    videoId: '1_jf6102-0-0',
    cursor: '',
    apiKey: 'demo'
  })
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const activeOperation =
    (operation === 'tools' && protocol !== 'mcp') ||
    (operation === 'languages' && protocol !== 'rest')
      ? 'search'
      : operation
  const request = prepare(protocol, activeOperation, inputs)

  function update(field: keyof Inputs): (value: string) => void {
    return (value) => setInputs((current) => ({ ...current, [field]: value }))
  }

  async function send(): Promise<void> {
    setLoading(true)
    const started = performance.now()
    try {
      const response = await fetch(request.path, {
        method: request.method,
        headers: request.headers,
        body: request.body
      })
      const text = await response.text()
      const { pretty, embedUrl } = parseBody(protocol, text)
      setResult({
        status: response.status,
        ms: Math.round(performance.now() - started),
        rateLimit: RATE_LIMIT_HEADERS.flatMap((name) => {
          const value = response.headers.get(name)
          return value == null ? [] : [[name, value] as [string, string]]
        }),
        body: pretty,
        embedUrl
      })
    } catch (error) {
      setResult({
        status: 0,
        ms: Math.round(performance.now() - started),
        rateLimit: [],
        body: String(error),
        embedUrl: null
      })
    } finally {
      setLoading(false)
    }
  }

  const statusColor =
    result == null
      ? ''
      : result.status >= 200 && result.status < 300
        ? 'bg-emerald-100 text-emerald-800'
        : result.status === 429
          ? 'bg-amber-100 text-amber-800'
          : 'bg-red-100 text-red-800'

  return (
    <main className="min-h-screen bg-stone-100 px-4 py-8 text-stone-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-bold">Arclight for agents</h1>
          <p className="max-w-3xl text-sm text-stone-600">
            JESUS, Magdalena and the LUMO gospels. Search in a language, then
            get one video in that language: an embed you can paste, raw HLS and
            MP4, and translated text. Language defaults to en. If a video is not
            offered in a language you get an error listing the ones it is, never
            English instead. Demo key <code className="font-mono">demo</code>{' '}
            allows 60 requests a minute; no key allows 10.
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <a className="text-blue-700 underline" href="/agents/v1/docs">
              REST docs
            </a>
            <a
              className="text-blue-700 underline"
              href="/agents/v1/openapi.json"
            >
              openapi.json
            </a>
            <span className="font-mono break-all text-stone-600">
              MCP: {origin}/agents/mcp
            </span>
          </p>
        </header>

        <div className="flex flex-col gap-4 rounded-lg border border-stone-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-lg bg-stone-100 p-1">
              <Tab
                active={protocol === 'rest'}
                onClick={() => setProtocol('rest')}
              >
                REST
              </Tab>
              <Tab
                active={protocol === 'mcp'}
                onClick={() => setProtocol('mcp')}
              >
                MCP
              </Tab>
            </div>
            <div className="flex gap-1 rounded-lg bg-stone-100 p-1">
              <Tab
                active={activeOperation === 'search'}
                onClick={() => setOperation('search')}
              >
                Search
              </Tab>
              <Tab
                active={activeOperation === 'get'}
                onClick={() => setOperation('get')}
              >
                Get
              </Tab>
              <Tab
                active={activeOperation === 'children'}
                onClick={() => setOperation('children')}
              >
                Children
              </Tab>
              {protocol === 'rest' && (
                <Tab
                  active={activeOperation === 'languages'}
                  onClick={() => setOperation('languages')}
                >
                  Languages
                </Tab>
              )}
              {protocol === 'mcp' && (
                <Tab
                  active={activeOperation === 'tools'}
                  onClick={() => setOperation('tools')}
                >
                  List tools
                </Tab>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_2fr_1fr_1fr_auto]">
            <Field
              label="Language (BCP-47)"
              value={inputs.language}
              onChange={update('language')}
              placeholder="en"
            />
            {activeOperation === 'get' || activeOperation === 'children' ? (
              <Field
                label="Video id"
                value={inputs.videoId}
                onChange={update('videoId')}
              />
            ) : (
              <Field
                label="Search words"
                value={inputs.query}
                onChange={update('query')}
                placeholder="all"
              />
            )}
            {activeOperation === 'children' ? (
              <Field
                label="Cursor"
                value={inputs.cursor}
                onChange={update('cursor')}
                placeholder="first page"
              />
            ) : activeOperation !== 'search' ? (
              <div />
            ) : (
              <Field
                label="Collection"
                value={inputs.collection}
                onChange={update('collection')}
                placeholder="JESUS, Magdalena, LUMO"
              />
            )}
            <Field
              label="x-api-key"
              value={inputs.apiKey}
              onChange={update('apiKey')}
              placeholder="none"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={loading}
              className="self-end rounded-md bg-red-700 px-5 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
            >
              {loading ? 'Sending…' : 'Send'}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map(
              ({ label, operation: exampleOperation, ...values }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setOperation(exampleOperation)
                    setInputs((current) => ({ ...current, ...values }))
                  }}
                  className="rounded-full border border-stone-300 px-3 py-1 text-xs text-stone-700 hover:bg-stone-100"
                >
                  {label}
                </button>
              )
            )}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-6">
            <Panel title="Request">
              <pre className="overflow-x-auto font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
                {toCurl(request, origin)}
              </pre>
            </Panel>
            {result?.embedUrl != null && (
              <Panel title="Embed preview">
                <div className="relative w-full pt-[56.25%]">
                  <iframe
                    src={result.embedUrl}
                    title="Embed preview"
                    allow="autoplay; fullscreen; picture-in-picture"
                    allowFullScreen
                    className="absolute inset-0 h-full w-full border-0"
                  />
                </div>
              </Panel>
            )}
          </div>
          <Panel
            title="Response"
            aside={
              result != null && (
                <span className="flex items-center gap-2 text-xs">
                  <span
                    className={`rounded px-2 py-0.5 font-mono font-bold ${statusColor}`}
                  >
                    {result.status}
                  </span>
                  <span className="text-stone-500">{result.ms} ms</span>
                </span>
              )
            }
          >
            {result == null ? (
              <p className="text-sm text-stone-500">Press Send.</p>
            ) : (
              <div className="flex flex-col gap-3">
                <dl className="flex flex-wrap gap-2">
                  {result.rateLimit.length === 0 && (
                    <span className="text-xs text-stone-500">
                      No rate-limit headers
                    </span>
                  )}
                  {result.rateLimit.map(([name, value]) => (
                    <div
                      key={name}
                      className="flex gap-1 rounded bg-stone-100 px-2 py-1 font-mono text-xs"
                    >
                      <dt className="text-stone-500">{name}</dt>
                      <dd className="font-bold">{value}</dd>
                    </div>
                  ))}
                </dl>
                <pre className="max-h-[70vh] overflow-auto rounded bg-stone-50 p-3 font-mono text-xs leading-relaxed">
                  {result.body}
                </pre>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </main>
  )
}
