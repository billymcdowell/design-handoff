/// <reference path="../pb_data/types.d.ts" />
// DH_KEEP_VERSIONS=N keeps the newest N versions of each screen. Runs hourly.
// (projects.frame_count is kept by the frame hooks in main.pb.js.)

cronAdd("prune_frame_versions", "17 * * * *", () => {
  const keep = require(`${__hooks}/lib/config.js`).keepVersions()
  if (keep > 0) {
    const deleted = require(`${__hooks}/lib/frames.js`).pruneVersions(keep, 500)
    if (deleted > 0) $app.logger().info("Pruned old frame versions", "deleted", deleted, "keep", keep)
  }
})
