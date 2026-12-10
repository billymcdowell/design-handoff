/// <reference path="../../pb_data/types.d.ts" />
// Helpers for frames.pb.js.

module.exports = {
  /**
   * Deletes the oldest versions of each screen beyond `keep`, at most `limit`
   * per call. Deleting a frame also deletes its layers and image files.
   */
  pruneVersions(keep, limit) {
    if (keep <= 0) return 0
    const rows = arrayOf(new DynamicModel({ id: "" }))
    $app
      .db()
      .newQuery(
        `SELECT f.id FROM frames f
         WHERE (SELECT COUNT(*) FROM frames g
                WHERE g.project = f.project AND g.name = f.name
                  AND (g.created > f.created OR (g.created = f.created AND g.id > f.id))) >= {:keep}
         LIMIT {:limit}`,
      )
      .bind({ keep, limit })
      .all(rows)
    let deleted = 0
    for (const row of rows) {
      try {
        $app.delete($app.findRecordById("frames", row.id))
        deleted++
      } catch (err) {
        $app.logger().warn("Couldn't delete old frame version", "id", row.id, "error", String(err))
      }
    }
    return deleted
  },
}
