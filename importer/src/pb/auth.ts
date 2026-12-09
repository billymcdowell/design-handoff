import PocketBase from "pocketbase"

export interface ConnectOptions {
  url: string
  email?: string
  password?: string
  token?: string
}

export interface Connection {
  pb: PocketBase
  userId: string
  role: string
}

/**
 * Connect to a Design Handoff PocketBase as a `users` record.
 * email + password signs in; a token (user JWT) is saved then refreshed.
 * Only `designer` accounts may write, so anything else is rejected here.
 */
export async function connect(opts: ConnectOptions): Promise<Connection> {
  const url = opts.url.replace(/\/+$/, "")
  const pb = new PocketBase(url)
  pb.autoCancellation(false)

  let record: Record<string, unknown>
  try {
    if (opts.email && opts.password) {
      const res = await pb.collection("users").authWithPassword(opts.email, opts.password)
      record = res.record as Record<string, unknown>
    } else if (opts.token) {
      pb.authStore.save(opts.token, null)
      const res = await pb.collection("users").authRefresh()
      record = res.record as Record<string, unknown>
    } else {
      throw new Error("Provide either email and password, or a token.")
    }
  } catch (err) {
    pb.authStore.clear()
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Could not sign in to ${url}: ${msg}`)
  }

  const role = typeof record.role === "string" ? record.role : ""
  if (role !== "designer") {
    pb.authStore.clear()
    throw new Error(
      `The signed-in account has role "${role || "none"}", but importing needs a designer. Ask an admin to set the role to designer in PocketBase Admin.`,
    )
  }
  return { pb, userId: String(record.id), role }
}
