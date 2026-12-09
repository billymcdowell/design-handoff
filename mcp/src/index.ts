#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { getDesignSpecs } from "./tools/get-design-specs.js"
import { getFoundations } from "./tools/get-foundations.js"
import { getLayerSpecs } from "./tools/get-layer-specs.js"
import { listFrames } from "./tools/list-frames.js"
import { listProjects } from "./tools/list-projects.js"

const codeFormatSchema = z.enum(["css", "tailwind", "react"])

// Compact JSON: indentation would add a large share of the tokens.
function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  }
}

function errorResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  }
}

const server = new McpServer({
  name: "design-handoff",
  version: "0.1.0",
})

server.tool(
  "get_design_specs",
  "Fetch a design-handoff frame (one screen): an image of the screen plus its layer tree. Prefer this when the user shares a /frame/{frameId} URL. Each layer has its position and size in px and, where set, layout (padding, auto layout as flexbox), styles, typography and the component it uses. Values equal to the CSS default are left out, and design tokens are given by name (see get_foundations). Generated code is left out unless include_code is true; get_layer_specs returns it for one layer.",
  {
    url: z
      .string()
      .optional()
      .describe(
        "Design-handoff frame URL or path, e.g. http://localhost:8090/frame/{frameId}?projectId=… or /frame/{frameId}"
      ),
    frame_id: z
      .string()
      .optional()
      .describe("PocketBase frames record id (15-char). Use instead of url."),
    include_code: z
      .boolean()
      .optional()
      .describe("Include generated CSS/Tailwind/React for every layer (default false; large)"),
    code_formats: z
      .array(codeFormatSchema)
      .optional()
      .describe("Which code formats to include when include_code is true (default: all)"),
    include_image: z
      .boolean()
      .optional()
      .describe("Include an image of the screen (default true)"),
  },
  async (args) => {
    try {
      const { specs, image } = await getDesignSpecs(args)
      const result = jsonResult(specs)
      return image ? { content: [...result.content, image] } : result
    } catch (err) {
      return errorResult(err)
    }
  }
)

server.tool(
  "list_projects",
  "List design-handoff projects visible to the authenticated user (id, name, frame_count). Use when the user has not shared a frame URL yet.",
  async () => {
    try {
      return jsonResult(await listProjects())
    } catch (err) {
      return errorResult(err)
    }
  }
)

server.tool(
  "list_frames",
  "List frames (screen versions) in a project. Each item includes a url_path you can pass to get_design_specs.",
  {
    project_id: z.string().describe("PocketBase projects record id"),
  },
  async ({ project_id }) => {
    try {
      return jsonResult(await listFrames(project_id))
    } catch (err) {
      return errorResult(err)
    }
  }
)

server.tool(
  "get_layer_specs",
  "Fetch one layer's specs by id, including generated CSS/Tailwind/React code. Use after get_design_specs to get code for the layer you are building.",
  {
    layer_id: z.string().describe("PocketBase layers record id"),
    include_code: z
      .boolean()
      .optional()
      .describe("Include generated CSS/Tailwind/React (default true)"),
    code_formats: z
      .array(codeFormatSchema)
      .optional()
      .describe("Which code formats to include when include_code is true (default: all)"),
  },
  async (args) => {
    try {
      return jsonResult(await getLayerSpecs(args))
    } catch (err) {
      return errorResult(err)
    }
  }
)

server.tool(
  "get_foundations",
  "List the design tokens (Figma variables and styles) synced to design-handoff, with their CSS variable name and value per mode. Layer specs name the tokens they use (e.g. styles.backgroundColorToken, typography.textStyle); use this to turn those names into var(--…) references or concrete values.",
  {
    query: z
      .string()
      .optional()
      .describe("Case-insensitive substring of the token name, e.g. \"primary\" or \"space/\""),
    category: z
      .enum(["color", "typography", "number", "shadow", "blur", "grid", "other"])
      .optional()
      .describe("Only tokens in this category"),
  },
  async (args) => {
    try {
      return jsonResult(await getFoundations(args))
    } catch (err) {
      return errorResult(err)
    }
  }
)

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
