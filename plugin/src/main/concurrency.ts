// ─── Concurrency helper ─────────────────────────────────────────────────────

/**
 * Runs `worker` over `items` with at most `concurrency` calls in flight. A
 * new item starts as soon as any call finishes (no batch barriers). Results
 * keep the input order; the first error rejects once in-flight calls settle.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency = 5,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failed = false
  let firstError: unknown

  async function lane(): Promise<void> {
    while (!failed && next < items.length) {
      const index = next++
      try {
        results[index] = await worker(items[index], index)
      } catch (err) {
        if (!failed) firstError = err
        failed = true
      }
    }
  }

  const lanes = Math.max(1, Math.min(concurrency, items.length))
  await Promise.all(Array.from({ length: lanes }, lane))
  if (failed) throw firstError
  return results
}
