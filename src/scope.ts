import type { MemoryScope } from '@tanstack/ai-memory'

function encodeSegment(value: string | undefined): string {
  return value === undefined ? '0' : `1${encodeURIComponent(value)}`
}

/**
 * Encodes a TanStack AI {@link MemoryScope} into an injective, collision-free
 * Claude-Mem `project` identifier.
 *
 * Uses `:` as the segment delimiter because `encodeURIComponent` always escapes
 * `:` to `%3A`, and prefixes defined values with `1` vs `0` for `undefined` so
 * missing fields never collide with literal `'_'` or `''` values.
 */
export function scopeToProject(
  scope: MemoryScope,
  prefix = 'tanstack-ai',
): string {
  const cleanPrefix = encodeURIComponent(prefix.trim() || 'tanstack-ai')
  const parts = [
    cleanPrefix,
    encodeSegment(scope.tenantId),
    encodeSegment(scope.userId),
    encodeSegment(scope.threadId),
  ]
  if (scope.namespace !== undefined) {
    parts.push(encodeSegment(scope.namespace))
  }
  return parts.join(':')
}
