import { useCallback, useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { fetchServerSentEvents, useChat } from '@tanstack/ai-react'
import { Brain, RefreshCw, Send, Square } from 'lucide-react'

const DEMO_THREAD_ID = 'claude-mem-demo'

interface StoredFact {
  id: string
  text: string
  createdAt?: string
}

export const Route = createFileRoute('/demo/claude-mem')({
  component: ClaudeMemDemo,
})

function ClaudeMemDemo() {
  const [input, setInput] = useState('')
  const [facts, setFacts] = useState<Array<StoredFact>>([])
  const [loadingFacts, setLoadingFacts] = useState(false)

  const { messages, sendMessage, isLoading, stop } = useChat({
    threadId: DEMO_THREAD_ID,
    connection: fetchServerSentEvents('/demo/api/claude-mem'),
  })

  const refreshFacts = useCallback(async () => {
    setLoadingFacts(true)
    try {
      const res = await fetch(
        `/demo/api/claude-mem?threadId=${encodeURIComponent(DEMO_THREAD_ID)}`,
      )
      if (res.ok) {
        const data = (await res.json()) as { facts?: Array<StoredFact> }
        setFacts(data.facts ?? [])
      }
    } finally {
      setLoadingFacts(false)
    }
  }, [])

  useEffect(() => {
    void refreshFacts()
  }, [refreshFacts, messages.length])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = input.trim()
    if (!trimmed || isLoading) return
    sendMessage(trimmed)
    setInput('')
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Brain className="h-6 w-6" />
          <div>
            <h1 className="text-2xl font-semibold">Claude-Mem + TanStack AI</h1>
            <p className="text-sm opacity-75">
              Cross-session memory via{' '}
              <code>@ajsai47/tanstack-ai-claude-mem</code> and{' '}
              <code>memoryMiddleware</code>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refreshFacts()}
          disabled={loadingFacts}
          className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
        >
          <RefreshCw
            className={`h-4 w-4 ${loadingFacts ? 'animate-spin' : ''}`}
          />
          Refresh memories
        </button>
      </header>

      <div className="grid gap-6 md:grid-cols-3">
        <section className="flex flex-col rounded-xl border p-4 md:col-span-2">
          <div className="mb-4 min-h-72 flex-1 space-y-3 overflow-y-auto">
            {messages.length === 0 ? (
              <p className="text-sm opacity-70">
                Tell the assistant a preference or decision, then ask about it
                later. Memories persist in your configured Claude-Mem worker or
                hosted MCP endpoint.
              </p>
            ) : (
              messages.map((message) => {
                const text = message.parts
                  .filter(
                    (part): part is { type: 'text'; content: string } =>
                      part.type === 'text' && typeof part.content === 'string',
                  )
                  .map((part) => part.content)
                  .join('')

                return (
                  <div
                    key={message.id}
                    className="rounded-lg border p-3 text-sm"
                  >
                    <div className="mb-1 text-xs font-semibold uppercase opacity-60">
                      {message.role}
                    </div>
                    <div className="whitespace-pre-wrap">{text}</div>
                  </div>
                )
              })
            )}
          </div>

          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Share a fact to remember or ask a follow-up..."
              className="flex-1 rounded-lg border px-3 py-2 text-sm"
            />
            {isLoading ? (
              <button
                type="button"
                onClick={stop}
                className="inline-flex items-center gap-1 rounded-lg border px-4 py-2 text-sm"
              >
                <Square className="h-4 w-4" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="inline-flex items-center gap-1 rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                Send
              </button>
            )}
          </form>
        </section>

        <aside className="rounded-xl border p-4">
          <h2 className="mb-3 text-sm font-semibold">
            Saved Memories ({facts.length})
          </h2>
          {facts.length === 0 ? (
            <p className="text-xs opacity-70">
              No saved memories yet for thread <code>{DEMO_THREAD_ID}</code>.
              Start a local Claude-Mem worker (<code>127.0.0.1:37777</code>) or
              configure <code>CLAUDE_MEM_MODE=mcp-http</code>.
            </p>
          ) : (
            <ul className="space-y-2 text-xs">
              {facts.map((fact) => (
                <li key={fact.id} className="rounded-lg border p-2">
                  <div className="whitespace-pre-wrap">{fact.text}</div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </main>
  )
}
