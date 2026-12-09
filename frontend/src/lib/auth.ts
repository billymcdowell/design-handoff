import { pb } from "./pocketbase"

/**
 * The web app signs in `users` accounts only. PocketBase admins use `/_/`;
 * an admin token in the app's localStorage would bypass every API rule.
 */
export const USERS_COLLECTION = "users"

export async function signInWithPassword(email: string, password: string) {
  return pb.collection(USERS_COLLECTION).authWithPassword(email, password)
}

/**
 * Refresh the stored session. A session left over from the old admin login
 * (another auth collection) is dropped, so the person signs in again.
 */
export async function refreshAuthSession() {
  if (!pb.authStore.isValid) return
  if (pb.authStore.record?.collectionName !== USERS_COLLECTION) {
    pb.authStore.clear()
    return
  }
  await pb.collection(USERS_COLLECTION).authRefresh()
}

/** Id of the signed-in user, for `owner` and `author` relations. */
export function currentUserId(): string {
  const id = pb.authStore.record?.id
  if (!id) throw new Error("Not signed in")
  return id
}
