import assert from "node:assert/strict"
import { after, before, describe, test } from "node:test"
import PocketBase from "pocketbase"
import type { MappedFrame, MappedLayer, MappedProject } from "../src/model.js"
import { connect, writeProject } from "../src/pb/index.js"
import { findBinary, startPocketBase, type LocalPb } from "./helpers/pocketbase.js"

const PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
)

function layer(name: string, type: MappedLayer["type"], children: MappedLayer[] = [], extra: Partial<MappedLayer> = {}): MappedLayer {
  return {
    zeplinId: `z-${name}`,
    name,
    type,
    x: 1,
    y: 2,
    width: 30,
    height: 40,
    sortOrder: 0,
    detail: {
      layout: { position: { x: 1, y: 2 }, dimensions: { width: 30, height: 40 } },
      styles: { opacity: 1 },
      typography: type === "TEXT" ? { fontFamily: "Inter", fontSize: "16px", fontWeight: 400, lineHeight: "normal", letterSpacing: "0px", color: "#000", textAlign: "left", textDecoration: "none", textTransform: "none" } : null,
      code: { css: "a{}", tailwind: "a", react: "<a/>" },
    },
    children,
    ...extra,
  }
}

function tree(): MappedLayer[] {
  const btnLabel = layer("Label", "TEXT")
  const btn = layer("Button", "INSTANCE", [btnLabel], { figmaNodeId: "1:2" })
  btn.detail.component = { kind: "INSTANCE", name: "Button" }
  return [layer("Header", "GROUP", [layer("Title", "TEXT"), btn]), layer("Footer", "RECTANGLE", [], { sortOrder: 1 })]
}
const TREE_SIZE = 5

function frame(name: string, hash: string, createdAt: number): MappedFrame {
  return { name, width: 375, height: 812, imageUrl: `https://img.test/${hash}.png`, figmaUrl: "https://www.figma.com/file/abc", contentHash: hash, createdAt, layers: tree() }
}

function project(): MappedProject {
  return {
    zeplinProjectId: "zp1",
    name: "Zeplin Import Test",
    sections: ["Onboarding", "Settings"],
    screens: [
      { zeplinScreenId: "s1", name: "Welcome", sectionName: "Onboarding", sortOrder: 0, versions: [frame("Welcome", "zeplin:v1", 1), frame("Welcome", "zeplin:v2", 2)] },
      { zeplinScreenId: "s2", name: "Profile", sectionName: "Settings", sortOrder: 1, versions: [frame("Profile", "zeplin:v3", 3)] },
    ],
  }
}

const downloadImage = async () => ({ bytes: PNG, contentType: "image/png" })
const bin = findBinary()

describe("writeProject", { skip: bin ? false : "backend/pocketbase binary not found" }, () => {
  let local: LocalPb
  let pb: PocketBase
  let userId: string

  before(async () => {
    local = await startPocketBase(bin!)
    const admin = new PocketBase(local.url)
    await admin.collection("_superusers").authWithPassword(local.adminEmail, local.adminPassword)
    await admin.collection("users").create({
      email: "designer@example.com",
      password: "designer-pass-123",
      passwordConfirm: "designer-pass-123",
      role: "designer",
      name: "Designer",
      verified: true,
    })
    await admin.collection("users").create({
      email: "dev@example.com",
      password: "developer-pass-123",
      passwordConfirm: "developer-pass-123",
      role: "developer",
      name: "Dev",
    })
    const conn = await connect({ url: local.url, email: "designer@example.com", password: "designer-pass-123" })
    pb = conn.pb
    userId = conn.userId
    assert.equal(conn.role, "designer")
  })

  after(async () => {
    await local?.stop()
  })

  test("connect rejects non-designers and accepts a token", async () => {
    await assert.rejects(connect({ url: local.url, email: "dev@example.com", password: "developer-pass-123" }), /designer/)
    const viaToken = await connect({ url: local.url, token: pb.authStore.token })
    assert.equal(viaToken.userId, userId)
  })

  test("dry run writes nothing", async () => {
    const r = await writeProject(pb, project(), { ownerId: userId, downloadImage: async () => assert.fail("must not download"), dryRun: true })
    assert.equal(r.projectId, null)
    assert.equal(r.projectCreated, true)
    assert.equal(r.sectionsCreated, 2)
    assert.equal(r.framesCreated, 3)
    assert.equal(r.layersCreated, 3 * TREE_SIZE)
    assert.equal((await pb.collection("projects").getFullList()).length, 0)
    assert.equal((await pb.collection("frames").getFullList()).length, 0)
  })

  test("writes project, sections, frames, layers, details", async () => {
    const seen: string[] = []
    const r = await writeProject(pb, project(), { ownerId: userId, downloadImage, onProgress: (e) => seen.push(e.phase) })
    assert.deepEqual(r.errors, [])
    assert.equal(r.projectCreated, true)
    assert.equal(r.sectionsCreated, 2)
    assert.equal(r.framesCreated, 3)
    assert.equal(r.framesSkipped, 0)
    assert.equal(r.layersCreated, 3 * TREE_SIZE)
    assert.ok(seen.includes("project") && seen.includes("sections") && seen.includes("frame"))

    const proj = await pb.collection("projects").getOne(r.projectId!)
    assert.equal(proj.owner, userId)
    assert.equal(proj.frame_count, 2)

    const sections = await pb.collection("sections").getFullList({ filter: `project = "${r.projectId}"`, sort: "sort_order" })
    assert.deepEqual(sections.map((s) => s.name), ["Onboarding", "Settings"])

    const frames = await pb.collection("frames").getFullList({ filter: `project = "${r.projectId}"`, sort: "created" })
    assert.equal(frames.length, 3)
    const welcome = frames.filter((f) => f.name === "Welcome")
    assert.deepEqual(welcome.map((f) => f.content_hash), ["zeplin:v1", "zeplin:v2"])
    assert.equal(welcome[0].section, sections[0].id)
    assert.equal(frames.find((f) => f.name === "Profile")!.section, sections[1].id)
    assert.equal(welcome[0].width, 375)
    assert.equal(welcome[0].figma_url, "https://www.figma.com/file/abc")
    assert.equal(welcome[1].sort_order, 0)
    assert.ok(welcome[0].image)

    const layers = await pb.collection("layers").getFullList({ filter: `frame = "${welcome[1].id}"` })
    assert.equal(layers.length, TREE_SIZE)
    const byName = new Map(layers.map((l) => [l.name, l]))
    assert.equal(byName.get("Header")!.parent, "")
    assert.equal(byName.get("Title")!.parent, byName.get("Header")!.id)
    assert.equal(byName.get("Label")!.parent, byName.get("Button")!.id)
    assert.equal(byName.get("Button")!.figma_node_id, "1:2")
    assert.equal(byName.get("Footer")!.sort_order, 1)
    assert.equal(byName.get("Button")!.type, "INSTANCE")
    assert.equal(byName.get("Button")!.clickable, true)

    const details = await pb.collection("layer_details").getFullList({ filter: `layer.frame = "${welcome[1].id}"` })
    assert.equal(details.length, TREE_SIZE)
    const btnDetail = details.find((d) => d.layer === byName.get("Button")!.id)!
    assert.deepEqual(btnDetail.component, { kind: "INSTANCE", name: "Button" })
    assert.equal(btnDetail.code.css, "a{}")
    const labelDetail = details.find((d) => d.layer === byName.get("Label")!.id)!
    assert.equal(labelDetail.typography.fontFamily, "Inter")
  })

  test("second run skips everything", async () => {
    const r = await writeProject(pb, project(), { ownerId: userId, downloadImage: async () => assert.fail("must not download") })
    assert.equal(r.projectCreated, false)
    assert.equal(r.sectionsCreated, 0)
    assert.equal(r.framesCreated, 0)
    assert.equal(r.framesSkipped, 3)
    assert.equal(r.layersCreated, 0)
    assert.equal((await pb.collection("projects").getFullList()).length, 1)
    assert.equal((await pb.collection("frames").getFullList()).length, 3)
  })

  test("a failing download is reported and leaves no partial frame", async () => {
    const p = project()
    p.screens[1].versions.push(frame("Profile", "zeplin:v4", 4))
    let calls = 0
    const r = await writeProject(pb, p, {
      ownerId: userId,
      downloadImage: async () => {
        calls++
        throw new Error("boom")
      },
    })
    assert.equal(calls, 1)
    assert.equal(r.framesCreated, 0)
    assert.equal(r.framesSkipped, 3)
    assert.equal(r.errors.length, 1)
    assert.equal(r.errors[0].versionHash, "zeplin:v4")
    assert.match(r.errors[0].message, /boom/)
  })

  test("a layer batch failure deletes the frame", async () => {
    const p = project()
    const bad = frame("Profile", "zeplin:v5", 5)
    bad.layers = [layer("Bad", "TEXT")]
    ;(bad.layers[0] as { type: string }).type = "NOT_A_TYPE"
    p.screens[1].versions.push(bad)
    const r = await writeProject(pb, p, { ownerId: userId, downloadImage })
    assert.equal(r.framesCreated, 0)
    assert.equal(r.errors.length, 1)
    assert.equal(r.errors[0].versionHash, "zeplin:v5")
    const frames = await pb.collection("frames").getFullList()
    assert.equal(frames.length, 3)
    assert.equal((await pb.collection("layers").getFullList()).length, 3 * TREE_SIZE)
  })

  test("targetProjectId imports into an existing project", async () => {
    const target = await pb.collection("projects").create({ owner: userId, name: "Elsewhere" })
    const r = await writeProject(pb, project(), { ownerId: userId, targetProjectId: target.id, downloadImage })
    assert.equal(r.projectId, target.id)
    assert.equal(r.projectCreated, false)
    assert.equal(r.framesCreated, 3)
    assert.equal(r.sectionsCreated, 2)
    assert.equal((await pb.collection("projects").getOne(target.id)).frame_count, 2)
    await assert.rejects(writeProject(pb, project(), { ownerId: userId, targetProjectId: "doesnotexist00", downloadImage }), /not found/)
  })

  test("a chunked layer set (>50 layers) is written", async () => {
    const wide = Array.from({ length: 120 }, (_, i) => layer(`L${i}`, "RECTANGLE", [], { sortOrder: i }))
    const p: MappedProject = {
      zeplinProjectId: "zp2",
      name: "Big",
      sections: [],
      screens: [{ zeplinScreenId: "b1", name: "Big", sortOrder: 0, versions: [{ ...frame("Big", "zeplin:big", 1), layers: wide }] }],
    }
    const r = await writeProject(pb, p, { ownerId: userId, downloadImage })
    assert.deepEqual(r.errors, [])
    assert.equal(r.layersCreated, 120)
    const frames = await pb.collection("frames").getFullList({ filter: `project = "${r.projectId}"` })
    assert.equal(frames[0].section, "")
    assert.equal((await pb.collection("layer_details").getFullList({ filter: `layer.frame = "${frames[0].id}"` })).length, 120)
  })
})
