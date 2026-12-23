# @ajsai47/tanstack-ai-claude-mem

Community [`MemoryAdapter`](https://tanstack.com/ai) for `@tanstack/ai-memory` backed by [Claude-Mem](https://github.com/thedotmack/claude-mem).

> Maintained as a community package under `ajsai47` (`https://github.com/ajsai47/tanstack-ai-claude-mem`); upstream Claude-Mem project: https://github.com/thedotmack/claude-mem.

## Install

```bash
npm install @ajsai47/tanstack-ai-claude-mem @tanstack/ai-memory @tanstack/ai
```

### Scaffold with TanStack CLI (Remote Add-on)

Create a new TanStack Start + TanStack AI app pre-wired with `memoryMiddleware({ adapter: claudeMem(...) })`, `.env.local` defaults, and an interactive `/demo/claude-mem` route in one command:

```bash
npx @tanstack/cli create my-app \
  --add-ons https://raw.githubusercontent.com/ajsai47/tanstack-ai-claude-mem/main/addon/add-on.json
```

Pass `--no-examples` to scaffold only `src/integrations/claude-mem/memory.ts`, `.env.local`, and dependencies without the demo routes.

### Agent Skills (TanStack Intent)

This package ships an official [TanStack Intent](https://tanstack.com/intent) Agent Skill (`skills/tanstack-ai-claude-mem/SKILL.md`) for coding agents. After installing the package, sync skills into your agent configuration with:

```bash
npx @tanstack/intent install
```

## Quick Start

### Local Claude-Mem worker (opt-in)

Start the local worker explicitly (or via `npx -y claude-mem@17.18.1 mcp` in stdio MCP setups), then connect `claudeMem()` to `memoryMiddleware`:

```ts
import { chat } from '@tanstack/ai'
import { openaiText } from '@tanstack/ai-openai'
import { memoryMiddleware } from '@tanstack/ai-memory'
import { claudeMem } from '@ajsai47/tanstack-ai-claude-mem'

const memory = claudeMem({
  mode: 'worker',
  worker: { baseUrl: 'http://127.0.0.1:37777' },
})

const stream = chat({
  adapter: openaiText('gpt-5.5'),
  messages: [{ role: 'user', content: 'Which cache did we pick?' }],
  threadId: 'thread-1',
  middleware: [
    memoryMiddleware({
      adapter: memory,
      scope: (ctx) => ({ threadId: ctx.threadId, userId: 'alice' }),
    }),
  ],
})
```

### Hosted Streamable-HTTP MCP (OAuth 2.1)

Connect to `https://cmem.ai/api/mcp` with an OAuth 2.1 access token (PKCE + Dynamic Client Registration — no static API keys):

```ts
import { CLAUDE_MEM_HOSTED_MCP_URL, claudeMem } from '@ajsai47/tanstack-ai-claude-mem'

const memory = claudeMem({
  mode: 'mcp-http',
  mcpHttp: {
    url: CLAUDE_MEM_HOSTED_MCP_URL,
    getAccessToken: async () => getSessionOAuthToken(),
  },
})
```

### Local stdio MCP descriptor (`claude-mem@17.18.1`)

Use `createClaudeMemStdioConfig()` with `@tanstack/ai-mcp/stdio` when running Claude-Mem tools via opt-in local stdio (`npx -y claude-mem@17.18.1 mcp`):

```ts
import { createMCPClient } from '@tanstack/ai-mcp'
import { stdioTransport } from '@tanstack/ai-mcp/stdio'
import { createClaudeMemStdioConfig } from '@ajsai47/tanstack-ai-claude-mem'

const mcp = await createMCPClient({
  transport: stdioTransport(createClaudeMemStdioConfig()),
})
```

## Contract Verification

This package runs and passes `runMemoryAdapterContract` from `@tanstack/ai-memory/testkit` across Worker HTTP, Streamable-HTTP MCP, and MCP tool-caller modes.

## License

MIT
