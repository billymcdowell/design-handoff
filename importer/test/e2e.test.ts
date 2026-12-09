import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { dirname, resolve } from "node:path"
import { after, before, describe, test } from "node:test"
import { fileURLToPath } from "node:url"
import PocketBase from "pocketbase"
import type { ZLayer } from "../src/zeplin/types.js"
import { startFakeZeplin, type FakeZeplin } from "./helpers/fakeZeplin.js"
import { findBinary, startPocketBase, type LocalPb } from "./helpers/pocketbase.js"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const bin = findBinary()

interface CliResult {
  code: number | null
  stdout: string
  stderr: string
}

function runCli(args: string[], env: Record<string, string>): Promise<CliResult> {
  return new Promise((res, rej) => {
    const proc = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd: root,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
    })
    let stdout = ""
    let stderr = ""
    proc.stdout.on("data", (d) => (stdout += d))
    proc.stderr.on("data", (d) => (stderr += d))
    proc.on("error", rej)
    proc.on("close", (code) => res({ code, stdout, stderr }))
  })
}

const countLayers = (ls: ZLayer[] = []): number => ls.reduce((n, l) => n + 1 + countLayers(l.layers), 0)

describe("zeplin-import CLI end to end", { skip: bin ? false : "backend/pocketbase binary not found" }, () => {
  let local: LocalPb
  let zeplin: FakeZeplin
  let admin: PocketBase
  let env: Record<string, string>
  let totalFrames = 0
  let totalLayers = 0
  let pid = ""

  before(async () => {
    zeplin = await startFakeZeplin()
    local = await startPocketBase(bin!)
    admin = new PocketBase(local.url)
    await admin.collection("_superusers").authWithPassword(local.adminEmail, local.adminPassword)
    await admin.collection("users").create({
      email: "designer@example.com",
      password: "designer-pass-123",
      passwordConfirm: "designer-pass-123",
      role: "designer",
      name: "Designer",
      verified: true,
    })
    env = {
      ZEPLIN_TOKEN: zeplin.token,
      ZEPLIN_API_URL: zeplin.apiUrl,
      DESIGN_HANDOFF_URL: local.url,
      DESIGN_HANDOFF_EMAIL: "designer@example.com",
      DESIGN_HANDOFF_PASSWORD: "designer-pass-123",
    }
    for (const s of zeplin.data.screens) {
      for (const v of s.versions) {
        totalFrames++
        totalLayers += countLayers(v.layers)
      }
    }
    pid = zeplin.project.id
  })

  after(async () => {
    await local?.stop()
    await zeplin?.stop()
  })

  test("--help prints usage", async () => {
    const r = await runCli(["--help"], {})
    assert.equal(r.code, 0)
    assert.match(r.stdout, /zeplin-import projects/)
  })

  test("missing env gives a clear error", async () => {
    const r = await runCli(["projects"], {})
    assert.notEqual(r.code, 0)
    assert.match(r.stderr, /ZEPLIN_TOKEN is not set/)
    const r2 = await runCli(["import", pid], { ZEPLIN_TOKEN: "x" })
    assert.match(r2.stderr, /DESIGN_HANDOFF_URL is not set/)
  })

  test("projects lists the project", async () => {
    const r = await runCli(["projects"], { ZEPLIN_TOKEN: zeplin.token, ZEPLIN_API_URL: zeplin.apiUrl })
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, new RegExp(`${pid}\\s+${zeplin.project.name}\\s+3\\s+active`))
  })

  test("a wrong token fails without leaking it", async () => {
    const r = await runCli(["projects"], { ZEPLIN_TOKEN: "wrong-secret-token", ZEPLIN_API_URL: zeplin.apiUrl })
    assert.notEqual(r.code, 0)
    assert.ok(!r.stderr.includes("wrong-secret-token"))
  })

  test("--dry-run writes nothing", async () => {
    const r = await runCli(["import", pid, "--dry-run"], env)
    assert.equal(r.code, 0, r.stderr)
    assert.match(r.stdout, /dry run/)
    assert.match(r.stdout, new RegExp(`frames:\\s+${totalFrames} would be created`))
    for (const c of ["projects", "sections", "frames", "layers", "foundations"]) {
      assert.equal((await admin.collection(c).getFullList()).length, 0, c)
    }
    assert.equal(zeplin.imageRequests(), 0)
  })

  test("import creates everything", async () => {
    const r = await runCli(["import", pid], env)
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.match(r.stdout, new RegExp(`frames:\\s+${totalFrames} created, 0 skipped`))
    assert.match(r.stdout, /errors:\s+0/)
    assert.match(r.stdout, /tokens:\s+5 added/)
    assert.ok(!r.stdout.includes("designer-pass-123") && !r.stderr.includes("designer-pass-123"))

    const projects = await admin.collection("projects").getFullList()
    assert.equal(projects.length, 1)
    assert.equal(projects[0].name, zeplin.project.name)
    const project = projects[0].id

    const sections = await admin.collection("sections").getFullList({ filter: `project = "${project}"`, sort: "sort_order" })
    assert.deepEqual(sections.map((s) => s.name), zeplin.data.sections.map((s) => s.name))

    const frames = await admin.collection("frames").getFullList({ filter: `project = "${project}"`, sort: "created" })
    assert.equal(frames.length, totalFrames)
    for (const f of frames) assert.ok(f.image, `frame ${f.content_hash} has an image`)
    const home = frames.filter((f) => f.name === "Home")
    assert.deepEqual(home.map((f) => f.content_hash), ["zeplin:ver_home_1", "zeplin:ver_home_2"])
    assert.equal(zeplin.imageRequests(), totalFrames)

    const layers = await admin.collection("layers").getFullList({ filter: `frame.project = "${project}"` })
    assert.equal(layers.length, totalLayers)
    const details = await admin.collection("layer_details").getFullList({ filter: `layer.frame.project = "${project}"` })
    assert.equal(details.length, totalLayers)

    const f = await admin.collection("foundations").getFullList()
    assert.equal(f.length, 1)
    const data = f[0].data as { sources: Record<string, { tokens: Record<string, unknown> }> }
    assert.deepEqual(Object.keys(data.sources), [`zeplin:${pid}`])
    assert.equal(Object.keys(data.sources[`zeplin:${pid}`].tokens).length, 5)
    assert.equal(f[0].variables_count, 2)
    assert.equal(f[0].styles_count, 3)
  })

  test("running again creates nothing new", async () => {
    const before = {
      frames: (await admin.collection("frames").getFullList()).length,
      layers: (await admin.collection("layers").getFullList()).length,
      projects: (await admin.collection("projects").getFullList()).length,
    }
    const imagesBefore = zeplin.imageRequests()
    const r = await runCli(["import", pid], env)
    assert.equal(r.code, 0, r.stderr + r.stdout)
    assert.match(r.stdout, new RegExp(`frames:\\s+0 created, ${totalFrames} skipped`))
    assert.match(r.stdout, /layers:\s+0 created/)
    assert.match(r.stdout, /project:\s+existing/)
    assert.match(r.stdout, /tokens:\s+unchanged/)
    assert.equal((await admin.collection("frames").getFullList()).length, before.frames)
    assert.equal((await admin.collection("layers").getFullList()).length, before.layers)
    assert.equal((await admin.collection("projects").getFullList()).length, before.projects)
    assert.equal(zeplin.imageRequests(), imagesBefore)
    const f = await admin.collection("foundations").getFullList()
    assert.equal((f[0].data as { history: unknown[] }).history.length, 1)
  })

  test("--into with several ids is rejected", async () => {
    const r = await runCli(["import", pid, "other", "--into", "abc"], env)
    assert.equal(r.code, 2)
    assert.match(r.stderr, /--into needs exactly one/)
  })
})
