/// <reference path="../../pb_data/types.d.ts" />
// Environment settings for self-hosters. See README → Configuration.

function flag(name) {
  return ["1", "true", "yes", "on"].includes(String($os.getenv(name) || "").trim().toLowerCase())
}

function int(name, fallback) {
  const value = parseInt(String($os.getenv(name) || "").trim(), 10)
  return Number.isFinite(value) ? value : fallback
}

module.exports = {
  /** Email domains that may sign up with Microsoft; empty allows any. */
  allowedEmailDomains() {
    return String($os.getenv("DH_ALLOWED_EMAIL_DOMAINS") || "")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
      .filter((d) => d)
  },
  /** Uploaded images need a short-lived file token (signed-in users only). */
  privateFiles() {
    return flag("DH_PRIVATE_FILES")
  },
  /** Versions to keep per screen; 0 keeps all. */
  keepVersions() {
    return Math.max(0, int("DH_KEEP_VERSIONS", 0))
  },
  /** Cron expression for PocketBase's scheduled backups, e.g. "0 3 * * *". */
  backupCron() {
    return String($os.getenv("DH_BACKUP_CRON") || "").trim()
  },
  backupKeep() {
    return Math.max(1, int("DH_BACKUP_KEEP", 7))
  },
  /** Shortest file-token lifetime when DH_PRIVATE_FILES is on. */
  FILE_TOKEN_SECONDS: 3600,
  /** File fields that DH_PRIVATE_FILES protects. */
  FILE_FIELDS: [
    ["frames", "image"],
    ["frames", "thumbnail"],
    ["projects", "thumbnail"],
    ["library_components", "preview"],
    ["library_component_variants", "preview"],
  ],
}
