// Seeds data through PocketBase's REST API, as the Figma plugin would.

import { randomBytes } from "node:crypto"
import { solidPng } from "../../backend/tests/png.mjs"

export const PASSWORD = "user-pass-123456"

type Json = Record<string, unknown>
export type Rec = Json & { id: string; collectionId: string; created: string; updated: string }
export interface User {
  token: string
  record: Rec & { email: string; role: string; name: string }
}

/** A short random suffix so names and emails don't clash between tests. */
export function unique(label: string) {
  return `${label} ${randomBytes(3).toString("hex")}`
}

export class Api {
  private constructor(
    readonly url: string,
    readonly adminToken: string,
  ) {}

  static async connect(url: string, email: string, password: string) {
    const res = await fetch(`${url}/api/collections/_superusers/auth-with-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: email, password }),
    })
    if (!res.ok) throw new Error(`admin login failed: ${res.status} ${await res.text()}`)
    const { token } = (await res.json()) as { token: string }
    return new Api(url, token)
  }

  async request<T = Rec>(
    path: string,
    { method = "GET", token, json, body }: { method?: string; token?: string; json?: unknown; body?: BodyInit } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {}
    if (token) headers.Authorization = token
    if (json !== undefined) headers["Content-Type"] = "application/json"
    const res = await fetch(this.url + path, {
      method,
      headers,
      body: json !== undefined ? JSON.stringify(json) : body,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`)
    return (text ? JSON.parse(text) : null) as T
  }

  async createUser(role: "designer" | "developer", name = unique(role)): Promise<User> {
    const email = `${name.replace(/\W+/g, "-").toLowerCase()}@example.com`
    await this.request("/api/collections/users/records", {
      method: "POST",
      token: this.adminToken,
      json: { email, password: PASSWORD, passwordConfirm: PASSWORD, role, name, verified: true },
    })
    return this.request<User>("/api/collections/users/auth-with-password", {
      method: "POST",
      json: { identity: email, password: PASSWORD },
    })
  }

  create(user: User, collection: string, json: Json) {
    return this.request(`/api/collections/${collection}/records`, { method: "POST", token: user.token, json })
  }

  update(user: User, collection: string, id: string, json: Json) {
    return this.request(`/api/collections/${collection}/records/${id}`, { method: "PATCH", token: user.token, json })
  }

  createProject(user: User, name = unique("Project"), extra: Json = {}) {
    return this.create(user, "projects", { owner: user.record.id, name, ...extra })
  }

  createSection(user: User, project: Rec, name: string, sortOrder: number) {
    return this.create(user, "sections", { project: project.id, name, sort_order: sortOrder })
  }

  /** Publishes one version of a screen with a real PNG of its size. */
  publishFrame(
    user: User,
    project: Rec,
    name: string,
    { width = 400, height = 800, section, image }: { width?: number; height?: number; section?: string; image?: Uint8Array<ArrayBuffer> } = {},
  ) {
    const form = new FormData()
    form.set("project", project.id)
    form.set("name", name)
    form.set("width", String(width))
    form.set("height", String(height))
    if (section) form.set("section", section)
    form.set("image", new Blob([image ?? solidPng(width, height)], { type: "image/png" }), "frame.png")
    return this.request(`/api/collections/frames/records`, { method: "POST", token: user.token, body: form })
  }

  /** Adds a layer and its specs to a frame. */
  async addLayer(
    user: User,
    frame: Rec,
    layer: { name: string; x: number; y: number; width: number; height: number; type?: string; sort_order?: number },
    details: Json = {},
  ) {
    const created = await this.create(user, "layers", {
      frame: frame.id,
      type: "FRAME",
      clickable: true,
      ...layer,
    })
    await this.create(user, "layer_details", {
      layer: created.id,
      layout: { position: { x: layer.x, y: layer.y }, dimensions: { width: layer.width, height: layer.height } },
      styles: {},
      code: { css: "", tailwind: "", react: "" },
      ...details,
    })
    return created
  }

  /** Starts the webhook delivery worker now instead of at the next minute. */
  kickWebhookWorker() {
    return this.request("/api/crons/webhooks_worker", { method: "POST", token: this.adminToken })
  }
}
