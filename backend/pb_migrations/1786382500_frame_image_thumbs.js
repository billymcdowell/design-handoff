/// <reference path="../pb_data/types.d.ts" />
/**
 * Frame cards in the project grid were loading the full Figma export (up to
 * 4096px / 4.5 MB each). Allow an 800px-wide thumb so the web app can request
 * `?thumb=800x0` for previews; the frame viewer keeps the full image.
 */
const FRAME_THUMBS = ["800x0"]

migrate(
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    for (const name of ["image", "thumbnail"]) {
      frames.fields.getByName(name).thumbs = FRAME_THUMBS
    }
    app.save(frames)
  },
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    for (const name of ["image", "thumbnail"]) {
      frames.fields.getByName(name).thumbs = []
    }
    app.save(frames)
  },
)
