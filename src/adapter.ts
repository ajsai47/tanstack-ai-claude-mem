import type {
  MemoryAdapter,
  MemoryFact,
  MemoryFragment,
  MemoryScope,
  MemorySnapshot,
  MemoryTurn,
  RecallResult,
  SaveReceipt,
} from '@tanstack/ai-memory'
import { scopeToProject } from './scope.js'
import {
  createMcpClientTransport,
  createMcpHttpTransport,
  createWorkerTransport,
  type ClaudeMemTransport,
  type McpHttpTransportOptions,
  type McpToolCaller,
  type WorkerTransportOptions,
} from './transport.js'

export interface ClaudeMemOptions {
  /**
   * Transport configuration:
   * - `'worker'` (default): local or HTTPS Claude-Mem worker REST API (`http://127.0.0.1:37777`)
   * - `'mcp-http'`: Streamable-HTTP MCP endpoint (e.g. `https://cmem.ai/api/mcp` with OAuth 2.1)
   * - `'mcp-client'`: caller-supplied MCP tool caller (`mcpClient`)
   * - Or pass a custom {@link ClaudeMemTransport} directly via `transportImpl`
   */
  mode?: 'worker' | 'mcp-http' | 'mcp-client'
  /** Options for `mode: 'worker'`. */
  worker?: WorkerTransportOptions
  /** Options for `mode: 'mcp-http'`. */
  mcpHttp?: McpHttpTransportOptions
  /** Caller-supplied MCP tool caller for `mode: 'mcp-client'`. */
  mcpClient?: McpToolCaller
  /** Custom MCP save tool name when using `mcpClient` (default `'save_memory'`). */
  saveToolName?: string
  /** Custom transport override (useful for tests or custom embeddings/proxies). */
  transportImpl?: ClaudeMemTransport
  /** Prefix used when encoding {@link MemoryScope} into a Claude-Mem project key. */
  projectPrefix?: string
  /** Maximum number of memories returned by `recall` (default `6`). */
  topK?: number
  /** Custom prompt block formatter for recalled fragments. */
  render?: (fragments: Array<MemoryFragment>) => string
}

function defaultRender(fragments: Array<MemoryFragment>): string {
  if (fragments.length === 0) return ''
  return `Recalled memory:\n${fragments
    .map((f) => `- ${JSON.stringify(f.text)}`)
    .join('\n')}`
}

function formatTurnText(turn: MemoryTurn): string {
  const user = turn.user.trim()
  const assistant = turn.assistant.trim()
  if (user && assistant) {
    return `User: ${user}\nAssistant: ${assistant}`
  }
  return user || assistant
}

function deriveTurnTitle(turn: MemoryTurn): string {
  const firstLine = turn.user.trim().split(/\r?\n/)[0] ?? 'Conversation turn'
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine
}

function resolveTransport(options: ClaudeMemOptions): ClaudeMemTransport {
  if (options.transportImpl) return options.transportImpl
  const mode = options.mode ?? 'worker'
  if (mode === 'mcp-http') {
    return createMcpHttpTransport(options.mcpHttp)
  }
  if (mode === 'mcp-client') {
    if (!options.mcpClient) {
      throw new Error(
        "claudeMem({ mode: 'mcp-client' }) requires an `mcpClient` with `callTool(name, args)`.",
      )
    }
    return createMcpClientTransport(
      options.mcpClient,
      options.saveToolName !== undefined
        ? { saveToolName: options.saveToolName }
        : {},
    )
  }
  return createWorkerTransport(options.worker)
}

/**
 * Creates a TanStack AI {@link MemoryAdapter} backed by Claude-Mem.
 *
 * Scopes (`tenantId`, `userId`, `threadId`, `namespace`) are encoded injectively
 * into Claude-Mem's `project` key so distinct users, threads, and tenants never
 * bleed across boundaries.
 */
export function claudeMem(options: ClaudeMemOptions = {}): MemoryAdapter {
  const transport = resolveTransport(options)
  const prefix = options.projectPrefix ?? 'tanstack-ai'
  const topK = options.topK ?? 6
  const render = options.render ?? defaultRender

  return {
    id: 'claude-mem',
    name: 'Claude-Mem',

    async save(
      scope: MemoryScope,
      turn: MemoryTurn,
    ): Promise<Array<SaveReceipt>> {
      const project = scopeToProject(scope, prefix)
      const text = formatTurnText(turn)
      if (!text) {
        return [{ ok: true, latencyMs: 0 }]
      }
      const res = await transport.saveMemory({
        project,
        text,
        title: deriveTurnTitle(turn),
      })
      return [
        {
          ok: res.ok,
          latencyMs: res.latencyMs,
          ...(res.raw !== undefined ? { raw: res.raw } : {}),
          ...(res.error !== undefined ? { error: res.error } : {}),
        },
      ]
    },

    async recall(
      scope: MemoryScope,
      query: string,
      recallOptions?: { signal?: AbortSignal },
    ): Promise<RecallResult> {
      const project = scopeToProject(scope, prefix)
      const trimmed = query.trim()
      if (!trimmed) {
        return { systemPrompt: '', fragments: [] }
      }
      const res = await transport.searchMemory({
        project,
        query: trimmed,
        limit: topK,
        ...(recallOptions?.signal !== undefined
          ? { signal: recallOptions.signal }
          : {}),
      })
      if (!res.ok) {
        return {
          systemPrompt: '',
          fragments: [],
          raw: { error: res.error },
        }
      }
      const fragments: Array<MemoryFragment> = res.observations
        .slice(0, topK)
        .map((obs) => ({
          text: obs.text,
          source: obs.id,
        }))
      return {
        systemPrompt: render(fragments),
        fragments,
        raw: res.raw,
      }
    },

    async inspect(scope: MemoryScope): Promise<MemorySnapshot> {
      const project = scopeToProject(scope, prefix)
      const loader = transport.listObservations ?? transport.searchMemory
      const res = await loader({ project, query: '*', limit: 50 })
      return {
        takenAt: new Date().toISOString(),
        data: res.ok ? res.observations : { error: res.error },
      }
    },

    async listFacts(scope: MemoryScope): Promise<Array<MemoryFact>> {
      const project = scopeToProject(scope, prefix)
      const loader = transport.listObservations ?? transport.searchMemory
      const res = await loader({ project, query: '*', limit: 50 })
      if (!res.ok) return []
      return res.observations.map((obs) => ({
        id: obs.id,
        text: obs.text,
        source: 'claude-mem',
        ...(obs.createdAt !== undefined ? { createdAt: obs.createdAt } : {}),
      }))
    },
  }
}
