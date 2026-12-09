/// <reference path="../pb_data/types.d.ts" />
/**
 * projects.frame_count used to grow by one for every published version and
 * never shrink. Hooks now keep it at the number of screens; recount existing
 * projects once so they start correct.
 */
migrate(
  (app) => {
    app
      .db()
      .newQuery(
        "UPDATE projects SET frame_count = (SELECT COUNT(DISTINCT name) FROM frames WHERE frames.project = projects.id)",
      )
      .execute()
  },
  () => {
    // The old counts can't be recovered and were wrong anyway.
  },
)
