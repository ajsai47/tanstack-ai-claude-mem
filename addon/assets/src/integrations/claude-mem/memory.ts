import {
  memoryMiddleware,
  type MemoryAdapter,
  type MemoryScope,
} from '@tanstack/ai-memory'
import {
  CLAUDE_MEM_DEFAULT_WORKER_URL,
  CLAUDE_MEM_HOSTED_MCP_URL,
  claudeMem,
} from '@ajsai47/tanstack-ai-claude-mem'

export interface ClaudeMemAdapterConfig {
  /** Optional dynamic OAuth 2.1 access token resolver for `mcp-http` mode. */
  getAccessToken?: () => Promise<string | undefined> | string | undefined
}

/**
 * Creates a Claude-Mem {@link MemoryAdapter} configured from environment variables:
 * - `CLAUDE_MEM_MODE`: `'worker'` (default) or `'mcp-http'`
 * - `CLAUDE_MEM_WORKER_URL`: local or HTTPS worker URL (default `http://127.0.0.1:37777`)
 * - `CLAUDE_MEM_MCP_URL`: Streamable-HTTP MCP URL (default `https://cmem.ai/api/mcp`)
 * - `CLAUDE_MEM_PROJECT_PREFIX`: project namespace prefix (default `'tanstack-ai'`)
 */
export function createClaudeMemAdapter(
  config: ClaudeMemAdapterConfig = {},
): MemoryAdapter {
  const mode = process.env.CLAUDE_MEM_MODE === 'mcp-http' ? 'mcp-http' : 'worker'
  const projectPrefix = process.env.CLAUDE_MEM_PROJECT_PREFIX ?? 'tanstack-ai'

  if (mode === 'mcp-http') {
    return claudeMem({
      mode: 'mcp-http',
      projectPrefix,
      mcpHttp: {
        url: process.env.CLAUDE_MEM_MCP_URL ?? CLAUDE_MEM_HOSTED_MCP_URL,
        getAccessToken: config.getAccessToken,
      },
    })
  }

  return claudeMem({
    mode: 'worker',
    projectPrefix,
    worker: {
      baseUrl: process.env.CLAUDE_MEM_WORKER_URL ?? CLAUDE_MEM_DEFAULT_WORKER_URL,
    },
  })
}

export const claudeMemMemory = createClaudeMemAdapter()

/**
 * Convenience helper that wraps {@link memoryMiddleware} with the shared
 * Claude-Mem adapter. Always derive `scope` from server-verified session state
 * in production — never trust a client-supplied `userId` or `tenantId`.
 */
export function claudeMemMiddleware(
  scope: MemoryScope | (() => MemoryScope),
) {
  return memoryMiddleware({
    adapter: claudeMemMemory,
    scope: typeof scope === 'function' ? scope : () => scope,
  })
}
