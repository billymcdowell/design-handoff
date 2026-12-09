/// <reference path="../pb_data/types.d.ts" />
/**
 * The MCP server sends AI assistants an image of the screen. Frame images
 * are 2× exports of up to 20 MB, larger than models accept, so allow a thumb
 * that fits inside 1568×1568 (the largest size Claude reads without scaling).
 */
const MODEL_THUMB = "1568x1568f"

migrate(
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    const field = frames.fields.getByName("image")
    const thumbs = field.thumbs || []
    if (!thumbs.includes(MODEL_THUMB)) field.thumbs = [...thumbs, MODEL_THUMB]
    app.save(frames)
  },
  (app) => {
    const frames = app.findCollectionByNameOrId("frames")
    const field = frames.fields.getByName("image")
    field.thumbs = (field.thumbs || []).filter((t) => t !== MODEL_THUMB)
    app.save(frames)
  },
)
