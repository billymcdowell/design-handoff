import { describe, expect, test } from "vitest"
import { runWithConcurrency } from "./concurrency"

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe("runWithConcurrency", () => {
  test("keeps input order and never exceeds the limit", async () => {
    let active = 0
    let peak = 0
    const result = await runWithConcurrency(
      [30, 5, 20, 1, 10, 2],
      async (ms, i) => {
        active++
        peak = Math.max(peak, active)
        await wait(ms)
        active--
        return i
      },
      2,
    )
    expect(result).toEqual([0, 1, 2, 3, 4, 5])
    expect(peak).toBe(2)
  })

  test("starts the next item as soon as one finishes", async () => {
    const started: number[] = []
    await runWithConcurrency(
      [40, 5, 5, 5],
      async (ms, i) => {
        started.push(i)
        await wait(ms)
      },
      2,
    )
    // Items 2 and 3 start while item 0 is still running.
    expect(started).toEqual([0, 1, 2, 3])
  })

  test("rejects with the first error", async () => {
    await expect(
      runWithConcurrency([1, 2, 3], async (n) => {
        if (n === 2) throw new Error("boom")
        return n
      }),
    ).rejects.toThrow("boom")
  })
})
