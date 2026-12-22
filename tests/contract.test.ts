import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runMemoryAdapterContract } from '@tanstack/ai-memory/testkit'
import {
  CLAUDE_MEM_HOSTED_MCP_URL,
  CLAUDE_MEM_NPX_PACKAGE,
  assertSafeUrl,
  claudeMem,
  createClaudeMemHostedMcpConfig,
  createClaudeMemStdioConfig,
  scopeToProject,
} from '../src/index'

interface StoredRecord {
  id: number
  project: string
  title?: string
  text: string
  createdAtEpoch: number
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function filterObservations(
  store: Array<StoredRecord>,
  project: string,
  query: string,
  limit: number,
): Array<StoredRecord> {
  const scoped = store.filter((r) => r.project === project)
  if (query === '*') return scoped.slice(0, limit)
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0)
  return scoped
    .filter((r) => {
      const hay = `${r.title ?? ''} ${r.text}`.toLowerCase()
      return tokens.some((tok) => hay.includes(tok))
    })
    .slice(0, limit)
}

function startLocalClaudeMemTestServer() {
  let records: Array<StoredRecord> = []
  let nextId = 1

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    if (req.method === 'POST' && url.pathname === '/api/memory/save') {
      const body = await readJsonBody(req)
      const record: StoredRecord = {
        id: nextId++,
        project: String(body.project ?? 'default'),
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        text: String(body.text ?? ''),
        createdAtEpoch: Date.now(),
      }
      records.push(record)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: record.id, project: record.project }))
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/search') {
      const project = url.searchParams.get('project') ?? ''
      const query = url.searchParams.get('query') ?? ''
      const limit = Number(url.searchParams.get('limit') ?? '20')
      const matches = filterObservations(records, project, query, limit)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ observations: matches }))
      return
    }

    if (req.method === 'GET' && url.pathname === '/api/observations') {
      const project = url.searchParams.get('project') ?? ''
      const limit = Number(url.searchParams.get('limit') ?? '50')
      const matches = filterObservations(records, project, '*', limit)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ observations: matches }))
      return
    }

    if (req.method === 'POST' && url.pathname === '/mcp') {
      const rpc = await readJsonBody(req)
      const id = rpc.id ?? null
      const method = rpc.method
      if (method === 'initialize') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'mcp-session-id': 'test-session-1',
        })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: { protocolVersion: '2025-03-26', capabilities: {} },
          }),
        )
        return
      }
      if (method === 'tools/call') {
        const params = (rpc.params ?? {}) as {
          name?: string
          arguments?: Record<string, unknown>
        }
        const args = params.arguments ?? {}
        if (params.name === 'save_memory') {
          const record: StoredRecord = {
            id: nextId++,
            project: String(args.project ?? 'default'),
            ...(typeof args.title === 'string' ? { title: args.title } : {}),
            text: String(args.text ?? ''),
            createdAtEpoch: Date.now(),
          }
          records.push(record)
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          res.end(
            `data: ${JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                content: [{ type: 'text', text: JSON.stringify({ id: record.id }) }],
              },
            })}\n\n`,
          )
          return
        }
        if (params.name === 'search') {
          const matches = filterObservations(
            records,
            String(args.project ?? ''),
            String(args.query ?? ''),
            Number(args.limit ?? 20),
          )
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({ observations: matches }),
                  },
                ],
              },
            }),
          )
          return
        }
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  })

  return {
    async start(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind ephemeral port')
      }
      return `http://127.0.0.1:${addr.port}`
    },
    reset() {
      records = []
      nextId = 1
    },
    async close(): Promise<void> {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      )
    },
  }
}

const serverHandle = startLocalClaudeMemTestServer()
let baseUrl = ''

beforeAll(async () => {
  baseUrl = await serverHandle.start()
})

afterAll(async () => {
  await serverHandle.close()
})

runMemoryAdapterContract('claudeMem (Worker HTTP)', () => {
  serverHandle.reset()
  return claudeMem({
    mode: 'worker',
    worker: { baseUrl },
  })
})

runMemoryAdapterContract('claudeMem (Streamable-HTTP MCP)', () => {
  serverHandle.reset()
  return claudeMem({
    mode: 'mcp-http',
    mcpHttp: { url: `${baseUrl}/mcp` },
  })
})

runMemoryAdapterContract('claudeMem (MCP tool caller)', () => {
  const store: Array<StoredRecord> = []
  let nextId = 1
  return claudeMem({
    mode: 'mcp-client',
    mcpClient: {
      async callTool(name, args) {
        if (name === 'save_memory') {
          const rec: StoredRecord = {
            id: nextId++,
            project: String(args.project ?? ''),
            ...(typeof args.title === 'string' ? { title: args.title } : {}),
            text: String(args.text ?? ''),
            createdAtEpoch: Date.now(),
          }
          store.push(rec)
          return { id: rec.id }
        }
        if (name === 'search') {
          const matches = filterObservations(
            store,
            String(args.project ?? ''),
            String(args.query ?? ''),
            Number(args.limit ?? 20),
          )
          return { observations: matches }
        }
        throw new Error(`Unexpected tool: ${name}`)
      },
    },
  })
})

describe('@ajsai47/tanstack-ai-claude-mem unit behavior', () => {
  it('encodes scopes injectively without delimiter collisions', () => {
    const a = scopeToProject({ threadId: 'a:b', userId: 'c' })
    const b = scopeToProject({ threadId: 'b', userId: 'a:c' })
    const c = scopeToProject({ threadId: 's1', userId: '_' })
    const d = scopeToProject({ threadId: 's1' })
    const e = scopeToProject({ threadId: 's1', namespace: 'ns1' })
    expect(new Set([a, b, c, d, e]).size).toBe(5)
  })

  it('pins verified transports to claude-mem@17.18.1 and https://cmem.ai/api/mcp', () => {
    expect(CLAUDE_MEM_NPX_PACKAGE).toBe('claude-mem@17.18.1')
    expect(CLAUDE_MEM_HOSTED_MCP_URL).toBe('https://cmem.ai/api/mcp')
    expect(createClaudeMemStdioConfig()).toEqual({
      command: 'npx',
      args: ['-y', 'claude-mem@17.18.1', 'mcp'],
    })
    expect(createClaudeMemHostedMcpConfig()).toEqual({
      type: 'http',
      url: 'https://cmem.ai/api/mcp',
    })
  })

  it('refuses plaintext HTTP to non-loopback hosts unless allowInsecureHttp is true', () => {
    expect(() => assertSafeUrl('http://memory.internal:37777', false)).toThrow(
      /refusing plaintext HTTP/,
    )
    expect(assertSafeUrl('http://memory.internal:37777/', true)).toBe(
      'http://memory.internal:37777',
    )
    expect(assertSafeUrl('http://127.0.0.1:37777/', false)).toBe(
      'http://127.0.0.1:37777',
    )
    expect(assertSafeUrl('https://cmem.ai/api/mcp/', false)).toBe(
      'https://cmem.ai/api/mcp',
    )
  })

  it('forwards AbortSignal to recall and degrades cleanly on transport failure', async () => {
    let sawAborted = false
    const failing = claudeMem({
      mode: 'worker',
      worker: {
        baseUrl: 'http://127.0.0.1:37777',
        fetchImpl: async (_input, init) => {
          sawAborted = init?.signal?.aborted ?? false
          return new Response('server error', { status: 500 })
        },
      },
    })

    const ac = new AbortController()
    ac.abort()
    const recallRes = await failing.recall(
      { threadId: 't1' },
      'typescript',
      { signal: ac.signal },
    )
    expect(sawAborted).toBe(true)
    expect(recallRes.systemPrompt).toBe('')
    expect(recallRes.fragments).toEqual([])

    const saveRes = await failing.save(
      { threadId: 't1' },
      { user: 'hi', assistant: 'hello' },
    )
    expect(saveRes).toHaveLength(1)
    expect(saveRes[0]?.ok).toBe(false)
    expect(saveRes[0]?.error).toContain('HTTP 500')
  })
})
