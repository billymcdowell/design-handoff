import { test } from "node:test"
import assert from "node:assert/strict"
import { ZeplinClient, ZeplinError, fetchProjectExport } from "../src/zeplin/client.js"

const TOKEN = "secret-token-123"
const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init })

function mk(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: string[] = []
  const sleeps: number[] = []
  const client = new ZeplinClient({
    token: TOKEN,
    fetch: (async (u: any, init: any) => {
      calls.push(String(u))
      return handler(new URL(String(u)), init ?? {})
    }) as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  return { client, calls, sleeps }
}

test("paginates until a short page", async () => {
  const { client, calls } = mk((url) => {
    const off = Number(url.searchParams.get("offset"))
    assert.equal(url.searchParams.get("limit"), "100")
    const n = off === 0 ? 100 : off === 100 ? 100 : 7
    return json(Array.from({ length: n }, (_, i) => ({ id: `p${off + i}`, name: "x" })))
  })
  const projects = await client.listProjects()
  assert.equal(projects.length, 207)
  assert.equal(calls.length, 3)
})

test("sends auth header", async () => {
  const { client } = mk((_u, init) => {
    assert.equal((init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`)
    return json({ id: "p", name: "n" })
  })
  assert.equal((await client.getProject("p")).id, "p")
})

test("retries 429 honouring Retry-After", async () => {
  let n = 0
  const { client, sleeps } = mk(() =>
    n++ === 0 ? new Response("slow down", { status: 429, headers: { "retry-after": "3" } }) : json({ id: "p", name: "n" }),
  )
  await client.getProject("p")
  assert.deepEqual(sleeps, [3000])
})

test("retries 5xx with backoff then gives up", async () => {
  const { client, calls, sleeps } = mk(() => new Response("boom", { status: 503 }))
  await assert.rejects(client.getProject("p"), (e: any) => e instanceof ZeplinError && e.status === 503)
  assert.equal(calls.length, 6)
  assert.equal(sleeps.length, 5)
})

test("404 throws ZeplinError without token", async () => {
  const { client, calls } = mk(() => new Response('{"message":"Project not found"}', { status: 404 }))
  await assert.rejects(client.getProject("p"), (e: any) => {
    assert.ok(e instanceof ZeplinError)
    assert.equal(e.status, 404)
    assert.match(e.url, /\/projects\/p$/)
    assert.match(e.message, /Project not found/)
    assert.ok(!e.message.includes(TOKEN))
    return true
  })
  assert.equal(calls.length, 1)
})

test("downloadImage sends no auth header", async () => {
  const { client } = mk((_u, init) => {
    assert.equal((init.headers as any)?.Authorization, undefined)
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } })
  })
  const r = await client.downloadImage("https://cdn.example.com/a.png?sig=1")
  assert.deepEqual([...r.bytes], [1, 2, 3])
  assert.equal(r.contentType, "image/png")
})

function exportHandler(url: URL) {
  const p = url.pathname
  if (p.endsWith("/projects/P")) return json({ id: "P", name: "Proj" })
  if (p.endsWith("/screen_sections")) return json([{ id: "s1", name: "Sec" }])
  if (p.endsWith("/projects/P/screens")) return json([{ id: "A", name: "A" }, { id: "B", name: "B" }])
  if (p.endsWith("/A/versions")) return json([{ id: "a2" }, { id: "a1" }])
  if (p.endsWith("/B/versions")) return json([{ id: "b1" }])
  if (p.endsWith("/A/versions/latest")) return json({ id: "a2", created: 200 })
  if (p.endsWith("/B/versions/latest")) return json({ id: "b1", created: 50 })
  const m = p.match(/\/screens\/(\w+)\/versions\/(\w+)$/)
  if (m) return json({ id: m[2], created: { a1: 100, a2: 200, b1: 50 }[m[2]!] })
  return new Response("nope", { status: 404 })
}

test("fetchProjectExport sorts versions oldest first and keeps screen order", async () => {
  const { client } = mk(exportHandler)
  const progress: number[] = []
  const exp = await fetchProjectExport(client, "P", { onProgress: (e) => progress.push(e.index) })
  assert.equal(exp.project.name, "Proj")
  assert.equal(exp.sections.length, 1)
  assert.deepEqual(exp.screens.map((s) => s.screen.id), ["A", "B"])
  assert.deepEqual(exp.screens[0]!.versions.map((v) => v.id), ["a1", "a2"])
  assert.equal(progress.length, 2)
})

test("fetchProjectExport latestOnly", async () => {
  const { client, calls } = mk(exportHandler)
  const exp = await fetchProjectExport(client, "P", { latestOnly: true })
  assert.deepEqual(exp.screens.map((s) => s.versions.map((v) => v.id)), [["a2"], ["b1"]])
  assert.ok(!calls.some((c) => /\/versions\?/.test(c)))
})

test("concurrency cap is respected", async () => {
  let cur = 0
  let max = 0
  const client = new ZeplinClient({
    token: TOKEN,
    maxConcurrency: 2,
    sleep: async () => {},
    fetch: (async () => {
      cur++
      max = Math.max(max, cur)
      await new Promise((r) => setTimeout(r, 5))
      cur--
      return json({ id: "p", name: "n" })
    }) as typeof fetch,
  })
  await Promise.all(Array.from({ length: 10 }, () => client.getProject("p")))
  assert.equal(max, 2)
})
