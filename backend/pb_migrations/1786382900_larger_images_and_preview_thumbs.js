/// <reference path="../pb_data/types.d.ts" />
/**
 * - Frame images may be up to 20 MB. The plugin now exports screens at 2×
 *   (WebP where it can) instead of shrinking tall screens below 1×.
 * - Thumbs for component previews and project thumbnails, so catalogue grids
 *   can load small images.
 */
const FRAME_IMAGE_MAX = 20 * 1024 * 1024

migrate(
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    for (const name of ["image", "thumbnail"]) {
      frames.fields.getByName(name).maxSize = FRAME_IMAGE_MAX
    }
    app.save(frames)

    for (const [collection, field, thumbs] of [
      ["library_components", "preview", ["480x0"]],
      ["library_component_variants", "preview", ["480x0"]],
      ["projects", "thumbnail", ["800x0"]],
    ]) {
      const col = app.findCollectionByNameOrId(collection)
      col.fields.getByName(field).thumbs = thumbs
      app.save(col)
    }
  },
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    for (const name of ["image", "thumbnail"]) {
      frames.fields.getByName(name).maxSize = 10 * 1024 * 1024
    }
    app.save(frames)

    for (const [collection, field] of [
      ["library_components", "preview"],
      ["library_component_variants", "preview"],
      ["projects", "thumbnail"],
    ]) {
      const col = app.findCollectionByNameOrId(collection)
      col.fields.getByName(field).thumbs = []
      app.save(col)
    }
  },
)
