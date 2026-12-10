/// <reference path="../pb_data/types.d.ts" />

// Sets projects.frame_count to the number of screens (distinct frame names) in
// a project. Versions of a screen share its name, so they count once.
module.exports = (app, projectId) => {
  if (!projectId) return
  let project
  try {
    project = app.findRecordById("projects", projectId)
  } catch (_) {
    return // the project itself is being deleted
  }
  const result = new DynamicModel({ n: 0 })
  app
    .db()
    .newQuery("SELECT COUNT(DISTINCT name) AS n FROM frames WHERE project = {:project}")
    .bind({ project: projectId })
    .one(result)
  if (project.getInt("frame_count") === result.n) return
  project.set("frame_count", result.n)
  app.saveNoValidate(project)
}
