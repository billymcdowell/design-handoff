/// <reference path="../pb_data/types.d.ts" />
/**
 * layers.type was a select with a fixed list of Figma node types, so every
 * new node type Figma adds (SLOT was the latest) failed the whole publish.
 * Make it plain text. The values move to a new column, which then takes the
 * old field's name.
 */
const TYPES = [
  "BOOLEAN_OPERATION", "CODE_BLOCK", "COMPONENT", "COMPONENT_SET", "CONNECTOR",
  "DOCUMENT", "ELLIPSE", "EMBED", "FRAME", "GROUP", "HIGHLIGHT", "INSTANCE",
  "INTERACTIVE_SLIDE_ELEMENT", "LINE", "LINK_UNFURL", "MEDIA", "PAGE",
  "POLYGON", "RECTANGLE", "SECTION", "SHAPE_WITH_TEXT", "SLICE", "SLIDE",
  "SLIDE_GRID", "SLIDE_ROW", "SLOT", "STAMP", "STAR", "STICKY", "TABLE", "TABLE_CELL",
  "TEXT", "TEXT_PATH", "TRANSFORM_GROUP", "VECTOR", "WASHI_TAPE", "WIDGET",
]

function swapField(app, makeField) {
  let layers = app.findCollectionByNameOrId("layers")
  layers.fields.add(makeField("type_next"))
  app.save(layers)
  app.db().newQuery("UPDATE layers SET type_next = type").execute()

  layers = app.findCollectionByNameOrId("layers")
  layers.fields.removeByName("type")
  app.save(layers)

  layers = app.findCollectionByNameOrId("layers")
  const next = layers.fields.getByName("type_next")
  next.name = "type"
  next.required = true
  app.save(layers)
}

migrate(
  (app) => {
    swapField(
      app,
      (name) =>
        new TextField({
          id: "txt_layers_type",
          name,
          max: 64,
          help: "Figma node type, e.g. FRAME, TEXT, INSTANCE",
        }),
    )
  },
  (app) => {
    swapField(
      app,
      (name) =>
        new SelectField({
          id: "sel_layers_type",
          name,
          maxSelect: 1,
          values: TYPES,
        }),
    )
  },
)
