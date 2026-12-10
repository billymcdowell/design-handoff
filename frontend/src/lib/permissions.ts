import type { RecordModel } from "pocketbase"
import type { User, UserRole } from "./types"

type AuthLike = Pick<User, "role"> | RecordModel | null | undefined

/** Safe default: treat missing/unknown roles as developer (read-only). */
export function getUserRole(user: AuthLike): UserRole {
  if (user && "role" in user && user.role === "designer") return "designer"
  return "developer"
}

/** Designers publish and manage content; everyone else is read-only. */
export function canManageContent(user: AuthLike): boolean {
  return getUserRole(user) === "designer"
}
