/// <reference path="../pb_data/types.d.ts" />
/**
 * Give every content collection `created` and `updated` times.
 *
 * component_libraries had no `updated`, so the conflict check in main.pb.js
 * (which compares `expected_updated`) never ran for the component catalogue
 * and two syncs could overwrite each other. The other collections get the
 * fields for sorting and for the admin UI (feedback had no date at all).
 * Existing rows are stamped with the migration time.
 */
const COLLECTIONS = [
  "sections",
  "feedback",
  "component_libraries",
  "library_components",
  "library_component_variants",
]

migrate(
  (app) => {
    const now = new Date().toISOString().replace("T", " ")
    for (const name of COLLECTIONS) {
      let col
      try {
        col = app.findCollectionByNameOrId(name)
      } catch (_) {
        continue
      }
      const added = []
      for (const [field, onUpdate] of [
        ["created", false],
        ["updated", true],
      ]) {
        if (col.fields.getByName(field)) continue
        col.fields.add(
          new AutodateField({
            id: `autodate_${name}_${field}`,
            name: field,
            onCreate: true,
            onUpdate,
          }),
        )
        added.push(field)
      }
      if (added.length === 0) continue
      app.save(col)
      for (const field of added) {
        app
          .db()
          .newQuery(`UPDATE {{${name}}} SET [[${field}]] = {:now} WHERE [[${field}]] = ''`)
          .bind({ now })
          .execute()
      }
    }
  },
  (app) => {
    for (const name of COLLECTIONS) {
      let col
      try {
        col = app.findCollectionByNameOrId(name)
      } catch (_) {
        continue
      }
      let changed = false
      for (const field of ["created", "updated"]) {
        const f = col.fields.getById(`autodate_${name}_${field}`)
        if (f) {
          col.fields.removeById(f.id)
          changed = true
        }
      }
      if (changed) app.save(col)
    }
  },
)
