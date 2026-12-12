#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { definitions } from "./control-schema.mjs";
import { callApp, connectionFile } from "./local-bridge.mjs";
import { normalizeAuthor } from "./agent-activity.mjs";

const arg = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const file = await connectionFile(
  arg("--project-dir", process.cwd()),
  arg("--project", "project:PROJECT"),
);
const server = new McpServer({ name: "cadkit", version: "0.2.0" });
// A stdio server lives for one client connection. Explicit names also
// identify short-lived CLI invocations and agents sharing one transport.
const instance = randomUUID();
function identity(agent) {
  const explicit = agent || process.env.CADKIT_AGENT_NAME;
  return explicit
    ? { author: normalizeAuthor(explicit) }
    : {
        author: normalizeAuthor(server.server.getClientVersion()?.name),
        instance,
      };
}
for (const [name, definition] of Object.entries(definitions)) {
  server.registerTool(
    name,
    {
      description: definition.description,
      inputSchema: definition.schema,
      annotations: {
        readOnlyHint: [
          "get_state",
          "wait_for_build",
          "inspect",
          "inspect_connection",
          "inspect_inserts",
          "query_geometry",
          "design_inputs",
          "plan_design",
          "check_requirements",
          "mechanical_report",
          "screenshot",
          "slicer_settings",
          "slice_status",
        ].includes(name),
        destructiveHint: [
          "remove_requirement",
          "save_requirement",
          "discard_proposal",
        ].includes(name),
        openWorldHint: false,
      },
    },
    async ({ agent, ...params }) => {
      try {
        const result = await callApp(file, name, params, identity(agent));
        if (name === "screenshot")
          return {
            content: [
              { type: "image", data: result.data, mimeType: "image/png" },
            ],
          };
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text", text: error.message }],
        };
      }
    },
  );
}
server.registerResource(
  "state",
  "cadkit://state",
  {
    mimeType: "application/json",
    description: "Current CadKit project and live UI state",
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(await callApp(file, "get_state", {}, identity())),
      },
    ],
  }),
);
server.registerResource(
  "mechanics",
  "cadkit://mechanics",
  {
    mimeType: "application/json",
    description:
      "First-class Joint, Interface and Fastening definitions, resolved participants, hardware BOM and latest revision-scoped validation. Joint motion metadata is not a solved assembly path.",
  },
  async (uri) => {
    const state = await callApp(file, "get_state", {}, identity());
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify({
            revision: state.revision,
            mechanics: state.mechanics,
            validation: state.mechanicalReport,
            selectedConnection: state.selectedConnection,
            hardwareView: state.hardwareView,
          }),
        },
      ],
    };
  },
);
await server.connect(new StdioServerTransport());
