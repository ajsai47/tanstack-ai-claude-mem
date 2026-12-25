export const CLAUDE_MEM_NPX_PACKAGE = 'claude-mem@17.18.1'
export const CLAUDE_MEM_HOSTED_MCP_URL = 'https://cmem.ai/api/mcp'
export const CLAUDE_MEM_DEFAULT_WORKER_URL = 'http://127.0.0.1:37777'

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024

export interface ClaudeMemObservation {
  id: string
  text: string
  title?: string
  createdAt?: string
}

export interface ClaudeMemTransport {
  saveMemory: (params: {
    project: string
    text: string
    title?: string
  }) => Promise<{ ok: boolean; latencyMs: number; raw?: unknown; error?: string }>
  searchMemory: (params: {
    project: string
    query: string
    limit: number
    signal?: AbortSignal
  }) => Promise<{
    ok: boolean
    observations: Array<ClaudeMemObservation>
    raw?: unknown
    error?: string
  }>
  listObservations?: (params: {
    project: string
    limit: number
    signal?: AbortSignal
  }) => Promise<{
    ok: boolean
    observations: Array<ClaudeMemObservation>
    raw?: unknown
    error?: string
  }>
}

/**
 * Minimal structural MCP tool caller interface. Compatible with custom MCP
 * wrappers or `@tanstack/ai-mcp` clients.
 */
export interface McpToolCaller {
  callTool: (
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<unknown>
}

export interface WorkerTransportOptions {
  /** Base URL of the local or HTTPS Claude-Mem worker (default `http://127.0.0.1:37777`). */
  baseUrl?: string
  /** Request timeout in milliseconds (default `10_000`). */
  timeoutMs?: number
  /** Allow plaintext HTTP to non-loopback hosts (default `false`). */
  allowInsecureHttp?: boolean
  /** Optional custom `fetch` implementation (for testing or custom runtimes). */
  fetchImpl?: typeof fetch
  /** Optional dynamic header provider (e.g. session/OAuth bearer token). */
  getHeaders?: () =>
    | Record<string, string>
    | Promise<Record<string, string>>
}

export interface McpHttpTransportOptions {
  /** Streamable-HTTP MCP endpoint (e.g. `https://cmem.ai/api/mcp`). */
  url?: string
  /** Request timeout in milliseconds (default `10_000`). */
  timeoutMs?: number
  /** Allow plaintext HTTP to non-loopback hosts (default `false`). */
  allowInsecureHttp?: boolean
  /** Optional custom `fetch` implementation. */
  fetchImpl?: typeof fetch
  /** Optional dynamic OAuth 2.1 access token resolver. */
  getAccessToken?: () => Promise<string | undefined> | string | undefined
  /** Optional MCP tool name used for saving memories (default `'save_memory'`). */
  saveToolName?: string
}

export interface StdioMcpDescriptor {
  command: string
  args: Array<string>
}

/**
 * Returns opt-in stdio transport options pinned to `claude-mem@17.18.1` for use
 * with `stdioTransport(...)` from `@tanstack/ai-mcp/stdio`.
 */
export function createClaudeMemStdioConfig(): StdioMcpDescriptor {
  return {
    command: 'npx',
    args: ['-y', CLAUDE_MEM_NPX_PACKAGE, 'mcp'],
  }
}

/**
 * Returns Streamable-HTTP transport options for the hosted OAuth 2.1
 * Claude-Mem MCP endpoint (`https://cmem.ai/api/mcp`).
 */
export function createClaudeMemHostedMcpConfig(): {
  type: 'http'
  url: typeof CLAUDE_MEM_HOSTED_MCP_URL
} {
  return {
    type: 'http',
    url: CLAUDE_MEM_HOSTED_MCP_URL,
  }
}

export function assertSafeUrl(rawUrl: string, allowInsecureHttp: boolean): string {
  const normalized = rawUrl.replace(/\/+$/, '')
  const parsed = new URL(normalized)
  const isLoopback =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]' ||
    parsed.hostname.endsWith('.localhost')

  if (parsed.protocol === 'http:' && !isLoopback && !allowInsecureHttp) {
    throw new Error(
      `Claude-Mem: refusing plaintext HTTP to non-loopback host "${parsed.hostname}". ` +
        'Use HTTPS (such as https://cmem.ai/api/mcp) or localhost, or set allowInsecureHttp: true only on trusted private networks.',
    )
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Claude-Mem: unsupported URL protocol "${parsed.protocol}".`)
  }
  return normalized
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function extractMcpPayload(raw: unknown): unknown {
  const rec = asRecord(raw)
  if (!rec) return raw
  if (Array.isArray(rec.content)) {
    const textPart = rec.content.find(
      (item): item is { type: string; text: string } =>
        item !== null &&
        typeof item === 'object' &&
        (item as { type?: unknown }).type === 'text' &&
        typeof (item as { text?: unknown }).text === 'string',
    )
    if (textPart) {
      try {
        return JSON.parse(textPart.text) as unknown
      } catch {
        return { text: textPart.text }
      }
    }
  }
  return raw
}

export function normalizeObservations(
  payload: unknown,
): Array<ClaudeMemObservation> {
  const unwrapped = extractMcpPayload(payload)
  let items: Array<unknown> = []

  if (Array.isArray(unwrapped)) {
    items = unwrapped
  } else {
    const rec = asRecord(unwrapped)
    if (rec) {
      const candidate =
        rec.observations ?? rec.results ?? rec.items ?? rec.data
      if (Array.isArray(candidate)) {
        items = candidate
      } else if (typeof rec.text === 'string' && rec.text.trim().length > 0) {
        items = [{ id: rec.id ?? '0', text: rec.text, title: rec.title }]
      }
    }
  }

  const out: Array<ClaudeMemObservation> = []
  for (let i = 0; i < items.length; i++) {
    const entry = asRecord(items[i])
    if (!entry) continue
    const text =
      asString(entry.text) ??
      asString(entry.narrative) ??
      asString(entry.summary) ??
      asString(entry.facts) ??
      asString(entry.title)
    if (!text || text.trim().length === 0) continue

    const rawId = entry.id ?? entry.observationId ?? String(i)
    const id =
      typeof rawId === 'string' || typeof rawId === 'number'
        ? String(rawId)
        : String(i)
    const title = asString(entry.title)
    const createdAt =
      asString(entry.createdAt) ??
      asString(entry.created_at) ??
      (typeof entry.createdAtEpoch === 'number'
        ? new Date(entry.createdAtEpoch).toISOString()
        : undefined)

    out.push({
      id,
      text,
      ...(title !== undefined ? { title } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
    })
  }
  return out
}

async function readBoundedText(
  response: Response,
  maxBytes = DEFAULT_MAX_RESPONSE_BYTES,
): Promise<string> {
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Claude-Mem response exceeded ${maxBytes} bytes limit`)
  }
  return text
}

function linkSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs)
  const onAbort = () => controller.abort(externalSignal?.reason)

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true })
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onAbort)
    },
  }
}

export function createWorkerTransport(
  options: WorkerTransportOptions = {},
): ClaudeMemTransport {
  const baseUrl = assertSafeUrl(
    options.baseUrl ?? CLAUDE_MEM_DEFAULT_WORKER_URL,
    options.allowInsecureHttp ?? false,
  )
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch

  async function requestJson(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
    externalSignal?: AbortSignal,
  ): Promise<{ ok: boolean; latencyMs: number; data?: unknown; error?: string }> {
    const start = Date.now()
    const { signal, cleanup } = linkSignal(timeoutMs, externalSignal)
    try {
      const extraHeaders = options.getHeaders ? await options.getHeaders() : {}
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'claude-mem-tanstack-ai/0.1.2',
        ...extraHeaders,
      }
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json'
      }
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        signal,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
      const latencyMs = Date.now() - start
      const text = await readBoundedText(response)
      if (!response.ok) {
        return {
          ok: false,
          latencyMs,
          error: `HTTP ${response.status}: ${text.slice(0, 300)}`,
        }
      }
      const data = text ? (JSON.parse(text) as unknown) : null
      return { ok: true, latencyMs, data }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      }
    } finally {
      cleanup()
    }
  }

  return {
    async saveMemory({ project, text, title }) {
      const res = await requestJson('POST', '/api/memory/save', {
        project,
        text,
        ...(title !== undefined ? { title } : {}),
      })
      return {
        ok: res.ok,
        latencyMs: res.latencyMs,
        ...(res.data !== undefined ? { raw: res.data } : {}),
        ...(res.error !== undefined ? { error: res.error } : {}),
      }
    },

    async searchMemory({ project, query, limit, signal }) {
      const params = new URLSearchParams({
        project,
        query,
        limit: String(limit),
      })
      const res = await requestJson(
        'GET',
        `/api/search?${params.toString()}`,
        undefined,
        signal,
      )
      if (!res.ok) {
        return {
          ok: false,
          observations: [],
          ...(res.error !== undefined ? { error: res.error } : {}),
        }
      }
      return {
        ok: true,
        observations: normalizeObservations(res.data),
        raw: res.data,
      }
    },

    async listObservations({ project, limit, signal }) {
      const params = new URLSearchParams({
        project,
        limit: String(limit),
      })
      const res = await requestJson(
        'GET',
        `/api/observations?${params.toString()}`,
        undefined,
        signal,
      )
      if (!res.ok) {
        return {
          ok: false,
          observations: [],
          ...(res.error !== undefined ? { error: res.error } : {}),
        }
      }
      return {
        ok: true,
        observations: normalizeObservations(res.data),
        raw: res.data,
      }
    },
  }
}

export function createMcpClientTransport(
  client: McpToolCaller,
  options: { saveToolName?: string } = {},
): ClaudeMemTransport {
  const saveToolName = options.saveToolName ?? 'save_memory'

  return {
    async saveMemory({ project, text, title }) {
      const start = Date.now()
      try {
        const raw = await client.callTool(saveToolName, {
          project,
          text,
          ...(title !== undefined ? { title } : {}),
        })
        return { ok: true, latencyMs: Date.now() - start, raw }
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },

    async searchMemory({ project, query, limit, signal }) {
      try {
        const raw = await client.callTool(
          'search',
          { project, query, limit },
          signal ? { signal } : undefined,
        )
        return {
          ok: true,
          observations: normalizeObservations(raw),
          raw,
        }
      } catch (err) {
        return {
          ok: false,
          observations: [],
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },

    async listObservations({ project, limit, signal }) {
      try {
        const raw = await client.callTool(
          'search',
          { project, query: '*', limit },
          signal ? { signal } : undefined,
        )
        return {
          ok: true,
          observations: normalizeObservations(raw),
          raw,
        }
      } catch (err) {
        return {
          ok: false,
          observations: [],
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  }
}

function parseSseJsonRpc(sseBody: string): Record<string, unknown> {
  const lines = sseBody.split(/\r?\n/)
  let lastJson: Record<string, unknown> | undefined
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') continue
    try {
      const parsed = JSON.parse(data) as unknown
      const rec = asRecord(parsed)
      if (rec) lastJson = rec
    } catch {
      // Ignore non-JSON SSE keepalive/control frames
    }
  }
  if (!lastJson) {
    throw new Error('Claude-Mem MCP SSE stream returned no JSON-RPC payload')
  }
  return lastJson
}

export function createMcpHttpTransport(
  options: McpHttpTransportOptions = {},
): ClaudeMemTransport {
  const url = assertSafeUrl(
    options.url ?? CLAUDE_MEM_HOSTED_MCP_URL,
    options.allowInsecureHttp ?? false,
  )
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? globalThis.fetch

  let mcpSessionId: string | undefined
  let initPromise: Promise<void> | undefined
  let rpcCounter = 0

  async function sendRpc(
    payload: Record<string, unknown>,
    externalSignal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const { signal, cleanup } = linkSignal(timeoutMs, externalSignal)
    try {
      const token = options.getAccessToken
        ? await options.getAccessToken()
        : undefined
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      }
      if (token) {
        headers.Authorization = `Bearer ${token}`
      }
      if (mcpSessionId) {
        headers['mcp-session-id'] = mcpSessionId
      }

      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal,
      })
      const sid = response.headers.get('mcp-session-id')
      if (sid) mcpSessionId = sid

      const text = await readBoundedText(response)
      if (!response.ok) {
        throw new Error(`Claude-Mem MCP HTTP ${response.status}: ${text.slice(0, 300)}`)
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (contentType.includes('text/event-stream')) {
        return parseSseJsonRpc(text)
      }
      const parsed = JSON.parse(text) as unknown
      const rec = asRecord(parsed)
      if (!rec) {
        throw new Error('Claude-Mem MCP returned a non-object JSON-RPC response')
      }
      return rec
    } finally {
      cleanup()
    }
  }

  async function ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (!initPromise) {
      initPromise = (async () => {
        const res = await sendRpc(
          {
            jsonrpc: '2.0',
            id: ++rpcCounter,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: {
                name: '@ajsai47/tanstack-ai-claude-mem',
                version: '0.1.0',
              },
            },
          },
          signal,
        )
        if (res.error) {
          const msg = asString(asRecord(res.error)?.message) ?? 'initialize failed'
          throw new Error(`Claude-Mem MCP initialize error: ${msg}`)
        }
      })().catch((err) => {
        initPromise = undefined
        throw err
      })
    }
    await initPromise
  }

  const caller: McpToolCaller = {
    async callTool(name, args, callOpts) {
      await ensureInitialized(callOpts?.signal)
      const res = await sendRpc(
        {
          jsonrpc: '2.0',
          id: ++rpcCounter,
          method: 'tools/call',
          params: { name, arguments: args },
        },
        callOpts?.signal,
      )
      if (res.error) {
        const msg = asString(asRecord(res.error)?.message) ?? 'MCP tool error'
        throw new Error(`Claude-Mem MCP error: ${msg}`)
      }
      const result = asRecord(res.result)
      if (result?.isError === true) {
        const payload = extractMcpPayload(result)
        const textMsg = asString(asRecord(payload)?.text) ?? 'MCP tool returned isError'
        throw new Error(textMsg)
      }
      return res.result ?? {}
    },
  }

  return createMcpClientTransport(
    caller,
    options.saveToolName !== undefined
      ? { saveToolName: options.saveToolName }
      : {},
  )
}
