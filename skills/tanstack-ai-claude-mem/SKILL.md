---
name: tanstack-ai-claude-mem
description: Use when persisting or recalling cross-session memory in TanStack AI with @ajsai47/tanstack-ai-claude-mem — covers claudeMem() with memoryMiddleware, server-side MemoryScope isolation via scopeToProject, local Worker HTTP, hosted OAuth 2.1 Streamable-HTTP MCP (https://cmem.ai/api/mcp), local stdio MCP (claude-mem@17.18.1), custom McpToolCaller wiring, and @tanstack/ai-devtools inspect/listFacts.
license: MIT
metadata:
  type: core
  library: "@ajsai47/tanstack-ai-claude-mem"
  library_version: "0.1.2"
---

# Claude-Mem Adapter for TanStack AI (`@ajsai47/tanstack-ai-claude-mem`)

Use `@ajsai47/tanstack-ai-claude-mem` when wiring persistent, searchable cross-session
memory backed by [Claude-Mem](https://github.com/thedotmack/claude-mem) into
`@tanstack/ai` via `memoryMiddleware` from `@tanstack/ai-memory`.

## When to use this adapter

- You want persistent memory across sessions or threads without rolling your own store.
- You run a local Claude-Mem worker (`http://127.0.0.1:37777`), connect to the hosted
  OAuth 2.1 Streamable-HTTP MCP server (`https://cmem.ai/api/mcp`), or already own an
  MCP client connected to `claude-mem@17.18.1`.
- You want built-in `@tanstack/ai-devtools` inspection (`inspect()` and `listFacts()`).

Do not use this just for within-turn conversation history — pass recent turns in the
`messages` array of `chat()`.

## Wire `claudeMem()` into `memoryMiddleware`

Always derive `MemoryScope` on the server from authenticated session state. Never trust
a client-supplied `userId` or `tenantId` from the request body.

```ts
import { chat, toServerSentEventsResponse, type AnyTextAdapter } from '@tanstack/ai'
import { memoryMiddleware } from '@tanstack/ai-memory'
import {
  CLAUDE_MEM_DEFAULT_WORKER_URL,
  claudeMem,
} from '@ajsai47/tanstack-ai-claude-mem'

interface AuthSession {
  userId: string
  tenantId?: string
  threadId: string
}

const memory = claudeMem({
  mode: 'worker',
  worker: {
    baseUrl: process.env.CLAUDE_MEM_WORKER_URL ?? CLAUDE_MEM_DEFAULT_WORKER_URL,
    timeoutMs: 10_000,
  },
  projectPrefix: 'my-app',
  topK: 6,
})

export function handleChat(
  adapter: AnyTextAdapter,
  session: AuthSession,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
) {
  const stream = chat({
    adapter,
    messages,
    threadId: session.threadId,
    middleware: [
      memoryMiddleware({
        adapter: memory,
        scope: () => ({
          tenantId: session.tenantId,
          userId: session.userId,
          threadId: session.threadId,
        }),
      }),
    ],
  })

  return toServerSentEventsResponse(stream)
}
```

## Choose a transport mode

`claudeMem(options)` supports three transport modes plus a custom `transportImpl` override:

### 1. Local or HTTPS Worker REST API (`mode: 'worker'`, default)

Calls `POST /api/memory/save`, `GET /api/search`, and `GET /api/observations`.

```ts
import { claudeMem } from '@ajsai47/tanstack-ai-claude-mem'

export const workerMemory = claudeMem({
  mode: 'worker',
  worker: {
    baseUrl: 'http://127.0.0.1:37777',
    getHeaders: async () => ({
      'X-Request-Source': 'tanstack-ai',
    }),
  },
})
```

### 2. Hosted Streamable-HTTP MCP with OAuth 2.1 (`mode: 'mcp-http'`)

Connects to `CLAUDE_MEM_HOSTED_MCP_URL` (`https://cmem.ai/api/mcp`) over JSON-RPC 2.0
(supporting both JSON and SSE responses and `mcp-session-id` tracking). Supply a dynamic
OAuth 2.1 access token via `getAccessToken` — never hardcode static API keys.

```ts
import {
  CLAUDE_MEM_HOSTED_MCP_URL,
  claudeMem,
} from '@ajsai47/tanstack-ai-claude-mem'

export function createHostedMemory(getSessionOAuthToken: () => Promise<string | undefined>) {
  return claudeMem({
    mode: 'mcp-http',
    mcpHttp: {
      url: CLAUDE_MEM_HOSTED_MCP_URL,
      getAccessToken: getSessionOAuthToken,
      timeoutMs: 10_000,
    },
  })
}
```

### 3. Existing MCP client or local stdio (`mode: 'mcp-client'`)

Pass any structural `McpToolCaller` (`callTool(name, args, options?)`). For opt-in local
stdio (`npx -y claude-mem@17.18.1 mcp`), pass `createClaudeMemStdioConfig()` to
`stdioTransport(...)` from `@tanstack/ai-mcp/stdio`, or `createClaudeMemHostedMcpConfig()`
for Streamable-HTTP MCP client config.

```ts
import {
  claudeMem,
  createClaudeMemHostedMcpConfig,
  createClaudeMemStdioConfig,
  type McpToolCaller,
} from '@ajsai47/tanstack-ai-claude-mem'

export const stdioDescriptor = createClaudeMemStdioConfig()
export const hostedDescriptor = createClaudeMemHostedMcpConfig()

export function createClientMemory(mcpClient: McpToolCaller) {
  return claudeMem({
    mode: 'mcp-client',
    mcpClient,
    saveToolName: 'save_memory',
  })
}
```

## Scope isolation and security invariants

- **Injective scope encoding:** `scopeToProject(scope, prefix)` encodes
  `{ tenantId, userId, threadId, namespace }` into a `:`-delimited Claude-Mem `project`
  key using `encodeURIComponent` with `1` (defined) vs `0` (undefined) markers. Distinct
  tenants, users, threads, and namespaces never collide.
- **No non-loopback plaintext HTTP:** `assertSafeUrl` rejects `http://` URLs targeting
  non-loopback hosts unless `allowInsecureHttp: true` is explicitly set (only for
  trusted private networks). Loopback (`localhost`, `127.0.0.1`, `::1`, `*.localhost`)
  and `https://` are allowed by default.
- **Bounded responses and cancellation:** Responses are capped at 2 MiB, requests enforce
  `timeoutMs` (default `10_000`), and `recall` forwards `AbortSignal` to the transport.
- **Non-fatal errors:** Failed transport calls return `{ ok: false, error }` on `save`
  and `{ systemPrompt: '', fragments: [], raw: { error } }` on `recall` so streaming
  responses degrade gracefully rather than crashing the turn.

```ts
import { scopeToProject } from '@ajsai47/tanstack-ai-claude-mem'

const projectKey = scopeToProject(
  { tenantId: 'acme', userId: 'alice', threadId: 'thread-1' },
  'my-app',
)
```

## Prompt formatting and DevTools

- Pass `topK` (default `6`) to cap recalled fragments and `render(fragments)` to customize
  the recalled `systemPrompt` block.
- `claudeMem()` implements `inspect(scope)` and `listFacts(scope)`, so
  `@tanstack/ai-devtools` displays stored Claude-Mem observations automatically.
- Custom transports or wrappers can verify full contract compliance with
  `runMemoryAdapterContract` from `@tanstack/ai-memory/testkit`.
