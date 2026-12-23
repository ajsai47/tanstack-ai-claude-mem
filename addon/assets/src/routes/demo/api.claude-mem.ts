import { createFileRoute } from '@tanstack/react-router'
import { chat, toServerSentEventsResponse } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { openaiText } from '@tanstack/ai-openai'
import { geminiText } from '@tanstack/ai-gemini'
import { ollamaText } from '@tanstack/ai-ollama'

import {
  claudeMemMemory,
  claudeMemMiddleware,
} from '#/integrations/claude-mem/memory'

function resolveTextAdapter() {
  if (process.env.ANTHROPIC_API_KEY) {
    return anthropicText('claude-haiku-4-5')
  }
  if (process.env.OPENAI_API_KEY) {
    return openaiText('gpt-4o')
  }
  if (process.env.GEMINI_API_KEY) {
    return geminiText('gemini-2.5-flash')
  }
  return ollamaText('mistral:7b')
}

export const Route = createFileRoute('/demo/api/claude-mem')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url)
        const threadId = url.searchParams.get('threadId')?.trim() || 'claude-mem-demo'
        // Replace with your authenticated server session userId in production.
        const userId = 'demo-user'
        const facts = claudeMemMemory.listFacts
          ? await claudeMemMemory.listFacts({ threadId, userId })
          : []
        return Response.json({ threadId, facts })
      },
      POST: async ({ request }) => {
        if (request.signal.aborted) {
          return new Response(null, { status: 499 })
        }

        const abortController = new AbortController()

        try {
          const body = await request.json()
          const { messages, threadId } = body
          const resolvedThreadId =
            typeof threadId === 'string' && threadId.trim()
              ? threadId.trim()
              : 'claude-mem-demo'

          // Derive scope server-side from your auth session in production.
          const scope = { threadId: resolvedThreadId, userId: 'demo-user' }

          const stream = chat({
            adapter: resolveTextAdapter(),
            messages,
            threadId: resolvedThreadId,
            abortController,
            middleware: [claudeMemMiddleware(scope)],
          })

          return toServerSentEventsResponse(stream, { abortController })
        } catch (error: unknown) {
          if (
            (error instanceof Error && error.name === 'AbortError') ||
            abortController.signal.aborted
          ) {
            return new Response(null, { status: 499 })
          }
          return Response.json(
            { error: 'Failed to process Claude-Mem chat request' },
            { status: 500 },
          )
        }
      },
    },
  },
})
