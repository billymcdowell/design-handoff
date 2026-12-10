# Design Handoff MCP

Local [Model Context Protocol](https://modelcontextprotocol.io/) server that lets an AI assistant read a design-handoff screen: an image of it, and every layer's layout, styles, typography and component, plus generated CSS / Tailwind / React on request.

## Prerequisites

1. Design Handoff running locally or on a server, e.g. `http://localhost:8090`
2. An account on it (designer or developer)

### Getting a token

In the web app's sidebar, choose **Connect an AI assistant**, then **Create MCP config**. The dialog shows a ready-made config with your server URL and a token that lasts 90 days and reads with your permissions. **Sign out everywhere** in the same dialog revokes every token.

## Install

```bash
cd mcp
npm install
npm run build   # optional; produces dist/ for node
```

## Cursor config

Add to your Cursor MCP settings (`~/.cursor/mcp.json` or project `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "design-handoff": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/design-handoff/mcp/src/index.ts"],
      "env": {
        "DESIGN_HANDOFF_URL": "http://localhost:8090",
        "DESIGN_HANDOFF_TOKEN": "<token from the app>"
      }
    }
  }
}
```

Or after `npm run build`:

```json
{
  "mcpServers": {
    "design-handoff": {
      "command": "node",
      "args": ["/absolute/path/to/design-handoff/mcp/dist/index.js"],
      "env": {
        "DESIGN_HANDOFF_URL": "http://localhost:8090",
        "DESIGN_HANDOFF_TOKEN": "<token from the app>"
      }
    }
  }
}
```

Restart Cursor (or reload MCP servers) after saving.

## Tools

| Tool | Purpose |
| --- | --- |
| `get_design_specs` | Primary: pass a `/frame/{frameId}` URL (or `frame_id`) → screen image + layer tree with specs |
| `list_projects` | Discover projects without a URL |
| `list_frames` | List frames in a project (includes `url_path`) |
| `get_layer_specs` | One layer's specs plus generated code |
| `get_foundations` | Design tokens with their CSS variable and value per mode (filter by `query` or `category`) |

### Example

User pastes:

`http://localhost:8090/frame/abc123def456789`

The model calls `get_design_specs` with that URL. It gets an image of the screen and compact JSON: `frame`, `layer_count` and `layers`, a tree where each layer has `x`, `y`, `width`, `height` and, when set, `layout`, `styles`, `typography`, `component` and `children`. To keep the payload small:

- values equal to the CSS default (opacity 1, no border, `line-height: normal`, …) are left out;
- tokens are given by name, e.g. `"backgroundColorToken": "Brand/Primary"` (`get_foundations` maps names to CSS variables);
- a text layer with mixed styles lists its `runs`, each with only what differs from the main style;
- generated code is left out.

Options on `get_design_specs`:

- `include_code: true` — add generated code for every layer (large)
- `code_formats: ["css"]` — only these formats when code is included
- `include_image: false` — skip the screen image

`get_layer_specs` includes all three code formats unless `include_code: false` or `code_formats` says otherwise.

The image is the screen resized to fit within 1568×1568 px (falling back to 800 px wide if that is still over 3.5 MB). It is read with a file token, so it works when the server keeps files private (`DH_PRIVATE_FILES`).

## Env

| Variable | Required | Description |
| --- | --- | --- |
| `DESIGN_HANDOFF_URL` | yes | PocketBase origin, no trailing slash |
| `DESIGN_HANDOFF_TOKEN` | yes | Token from **Connect an AI assistant** in the web app |

## Dev

```bash
cd mcp
npm install
npm run typecheck
npm test      # the server tests need backend/pocketbase or PB_BIN, else they skip
npm run dev   # stdio server (for MCP clients, not interactive use)
```
