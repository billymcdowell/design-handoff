import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PNG, startServer } from "./helpers.mjs"

let server
before(async () => {
  server = await startServer({ env: { DH_PRIVATE_FILES: "true", DH_BACKUP_CRON: "0 3 * * *" } })
  await server.setRateLimits(false)
})
after(() => server?.stop())

test("DH_PRIVATE_FILES makes images need a file token", async () => {
  const info = await server.api("/api/design-handoff/info")
  assert.equal(info.body.privateFiles, true)

  const designer = await server.createUser("private@example.com", "designer")
  const project = await server.api("/api/collections/projects/records", {
    method: "POST",
    token: designer.token,
    json: { owner: designer.record.id, name: "Private" },
  })
  const form = new FormData()
  form.set("project", project.body.id)
  form.set("name", "Secret screen")
  form.set("image", new Blob([PNG], { type: "image/png" }), "frame.png")
  const frame = (await server.api("/api/collections/frames/records", { method: "POST", token: designer.token, body: form })).body
  const url = `${server.url}/api/files/${frame.collectionId}/${frame.id}/${frame.image}`

  assert.notEqual((await fetch(url)).status, 200)
  const fileToken = await server.api("/api/files/token", { method: "POST", token: designer.token })
  assert.equal(fileToken.status, 200)
  assert.equal((await fetch(`${url}?token=${fileToken.body.token}`)).status, 200)

  // The token lasts an hour, so image URLs don't change every few minutes.
  const payload = JSON.parse(Buffer.from(fileToken.body.token.split(".")[1], "base64url").toString())
  assert.ok(payload.exp - Date.now() / 1000 > 3500)
})

test("DH_BACKUP_CRON schedules backups", async () => {
  const settings = await server.api("/api/settings", { token: await server.adminToken() })
  assert.equal(settings.body.backups.cron, "0 3 * * *")
  assert.equal(settings.body.backups.cronMaxKeep, 7)
})
