/// <reference path="../pb_data/types.d.ts" />
/**
 * Figma added SLOT nodes (component slots). layers.type is a select of node
 * types, so publishing any screen containing a slot failed validation.
 */
migrate(
  (app) => {
    const layers = app.findCollectionByNameOrId("layers")
    const type = layers.fields.getByName("type")
    if (!type.values.includes("SLOT")) {
      type.values = [...type.values, "SLOT"]
    }
    app.save(layers)
  },
  (app) => {
    const layers = app.findCollectionByNameOrId("layers")
    const type = layers.fields.getByName("type")
    type.values = type.values.filter((v) => v !== "SLOT")
    app.save(layers)
  },
)
