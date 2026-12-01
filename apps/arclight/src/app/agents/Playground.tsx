'use client'

import { ReactNode, useEffect, useState } from 'react'

type Protocol = 'rest' | 'graphql' | 'mcp'
type Operation = 'media' | 'languages' | 'tools'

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
}

const RATE_LIMIT_HEADERS = [
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'ratelimit-policy',
  'retry-after'
]

const EXAMPLES = [
  { mediaId: '1_jf6102-0-0', language: 'es', label: 'Birth of Jesus, es' },
  { mediaId: '1_jf6102-0-0', language: 'ja', label: 'Birth of Jesus, ja' },
  { mediaId: '1_jf-0-0', language: 'fr', label: 'JESUS film, fr' },
  { mediaId: '1_jf6102-0-0', language: 'zh-hans', label: '404: unsupported' },
  { mediaId: '1_jf6102-0-0', language: 'xyz', label: '404: unknown code' }
]

function graphqlQuery(operation: Operation): string {
  if (operation === 'languages') {
    return `query Languages($mediaId: ID!) {
  languages(mediaId: $mediaId) { code name }
}`
  }
  return `query Media($mediaId: ID!, $language: String!) {
  media(id: $mediaId, language: $language) {
    title
    description
    snippet
    studyQuestions
    bibleCitations { reference }
    hls
    shareUrl
    mp4 { quality height url }
    untranslated
  }
}`
}

function prepare(
  protocol: Protocol,
  operation: Operation,
  mediaId: string,
  language: string,
  apiKey: string,
  query: string
): PreparedRequest {
  const keyHeader: Record<string, string> =
    apiKey === '' ? {} : { 'x-api-key': apiKey }
  const id = encodeURIComponent(mediaId)
  if (protocol === 'rest') {
    return {
      method: 'GET',
      path:
        operation === 'languages'
          ? `/agents/v1/media/${id}/languages`
          : `/agents/v1/media/${id}/${encodeURIComponent(language)}`,
      headers: keyHeader
    }
  }
  if (protocol === 'graphql') {
    return {
      method: 'POST',
      path: '/agents/graphql',
      headers: { 'content-type': 'application/json', ...keyHeader },
      body: JSON.stringify(
        {
          query,
          variables:
            operation === 'languages' ? { mediaId } : { mediaId, language }
        },
        null,
        2
      )
    }
  }
  const message =
    operation === 'tools'
      ? { jsonrpc: '2.0', id: 1, method: 'tools/list' }
      : {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params:
            operation === 'languages'
              ? { name: 'list_languages', arguments: { mediaId } }
              : { name: 'get_media', arguments: { mediaId, language } }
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

function prettyBody(protocol: Protocol, text: string): string {
  try {
    const json = JSON.parse(text) as {
      result?: { content?: Array<{ type: string; text?: string }> }
    }
    const inner = json.result?.content?.[0]?.text
    if (protocol === 'mcp' && inner != null) {
      const unwrapped = {
        ...json,
        result: {
          ...json.result,
          content: [{ type: 'text', text: JSON.parse(inner) as unknown }]
        }
      }
      return JSON.stringify(unwrapped, null, 2)
    }
    return JSON.stringify(json, null, 2)
  } catch {
    return text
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
  const [operation, setOperation] = useState<Operation>('media')
  const [mediaId, setMediaId] = useState('1_jf6102-0-0')
  const [language, setLanguage] = useState('es')
  const [apiKey, setApiKey] = useState('demo')
  const [query, setQuery] = useState(graphqlQuery('media'))
  const [result, setResult] = useState<Result | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const activeOperation =
    operation === 'tools' && protocol !== 'mcp' ? 'media' : operation
  const request = prepare(
    protocol,
    activeOperation,
    mediaId,
    language,
    apiKey,
    query
  )

  function chooseOperation(next: Operation): void {
    setOperation(next)
    if (next !== 'tools') setQuery(graphqlQuery(next))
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
      setResult({
        status: response.status,
        ms: Math.round(performance.now() - started),
        rateLimit: RATE_LIMIT_HEADERS.flatMap((name) => {
          const value = response.headers.get(name)
          return value == null ? [] : [[name, value] as [string, string]]
        }),
        body: prettyBody(protocol, text)
      })
    } catch (error) {
      setResult({
        status: 0,
        ms: Math.round(performance.now() - started),
        rateLimit: [],
        body: String(error)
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
            One call: a media id and a BCP-47 code. You get the video files and
            every bit of metadata in exactly that language, or a clear error
            listing the languages that work. Same operation over REST, GraphQL
            and MCP. Demo key <code className="font-mono">demo</code> allows 60
            requests a minute; no key allows 10.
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
            <a className="text-blue-700 underline" href="/agents/graphql">
              GraphiQL
            </a>
            <span className="font-mono text-stone-600">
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
                active={protocol === 'graphql'}
                onClick={() => setProtocol('graphql')}
              >
                GraphQL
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
                active={activeOperation === 'media'}
                onClick={() => chooseOperation('media')}
              >
                Get media
              </Tab>
              <Tab
                active={activeOperation === 'languages'}
                onClick={() => chooseOperation('languages')}
              >
                List languages
              </Tab>
              {protocol === 'mcp' && (
                <Tab
                  active={activeOperation === 'tools'}
                  onClick={() => chooseOperation('tools')}
                >
                  List tools
                </Tab>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
            <label className="flex flex-col gap-1 text-xs font-semibold text-stone-500">
              Media id
              <input
                value={mediaId}
                onChange={(e) => setMediaId(e.target.value)}
                className="rounded-md border border-stone-300 px-3 py-2 font-mono text-sm text-stone-900"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-stone-500">
              Language (BCP-47)
              <input
                value={language}
                disabled={activeOperation !== 'media'}
                onChange={(e) => setLanguage(e.target.value)}
                className="rounded-md border border-stone-300 px-3 py-2 font-mono text-sm text-stone-900 disabled:opacity-40"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-stone-500">
              x-api-key
              <input
                value={apiKey}
                placeholder="none"
                onChange={(e) => setApiKey(e.target.value)}
                className="rounded-md border border-stone-300 px-3 py-2 font-mono text-sm text-stone-900"
              />
            </label>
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
            {EXAMPLES.map((example) => (
              <button
                key={example.label}
                type="button"
                onClick={() => {
                  setMediaId(example.mediaId)
                  setLanguage(example.language)
                  chooseOperation('media')
                }}
                className="rounded-full border border-stone-300 px-3 py-1 text-xs text-stone-700 hover:bg-stone-100"
              >
                {example.label}
              </button>
            ))}
          </div>

          {protocol === 'graphql' && activeOperation !== 'tools' && (
            <label className="flex flex-col gap-1 text-xs font-semibold text-stone-500">
              Query (max depth 4, max cost 40)
              <textarea
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                rows={12}
                spellCheck={false}
                className="rounded-md border border-stone-300 px-3 py-2 font-mono text-xs text-stone-900"
              />
            </label>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Request">
            <pre className="overflow-x-auto font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
              {toCurl(request, origin)}
            </pre>
          </Panel>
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
                <pre className="max-h-[60vh] overflow-auto rounded bg-stone-50 p-3 font-mono text-xs leading-relaxed">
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
