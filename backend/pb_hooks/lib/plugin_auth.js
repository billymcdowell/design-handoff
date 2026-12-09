/// <reference path="../../pb_data/types.d.ts" />
// Helpers for plugin_auth.pb.js. JSVM route handlers run in isolated
// contexts, so each handler require()s this file instead of sharing top-level
// variables.

/** How long a sign-in link stays usable. */
const TTL_SECONDS = 5 * 60

/** No 0/O or 1/I, so codes are easy to compare by eye. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

function cutoff() {
  return new Date(Date.now() - TTL_SECONDS * 1000).toISOString().replace("T", " ")
}

module.exports = {
  TTL_SECONDS,

  newCode() {
    const raw = $security.randomStringWithAlphabet(6, CODE_ALPHABET)
    return raw.slice(0, 3) + "-" + raw.slice(3)
  },

  /** Rejects anything that isn't a long random string. */
  validSecret(secret) {
    return typeof secret === "string" && secret.length >= 32 && secret.length <= 256
  },

  hashSecret(secret) {
    return $security.sha256(secret)
  },

  /** The session if it exists and hasn't expired, else null. */
  findActive(id) {
    if (!id) return null
    try {
      return $app.findFirstRecordByFilter("oauth_sessions", "id = {:id} && created > {:cutoff}", {
        id,
        cutoff: cutoff(),
      })
    } catch (_) {
      return null
    }
  },

  deleteExpired() {
    $app
      .db()
      .newQuery("DELETE FROM oauth_sessions WHERE created < {:cutoff}")
      .bind({ cutoff: cutoff() })
      .execute()
  },
}
