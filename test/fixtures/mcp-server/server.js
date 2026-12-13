// Reference "notes" MCP server, written to the task statement. Used only by
// Proofbook's meta-tests to prove the hidden tests are passable.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const notes = [];
const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

const server = new McpServer({ name: "notes", version: "1.0.0" });

server.registerTool(
  "add_note",
  {
    description: "Add a note",
    inputSchema: { title: z.string().min(1).max(100), body: z.string(), tags: z.array(z.string()).optional() },
  },
  async ({ title, body, tags }) => {
    const note = { id: notes.length + 1, title, body, tags: tags ?? [] };
    notes.push(note);
    return text({ id: note.id, title });
  },
);

server.registerTool(
  "list_notes",
  { description: "List notes, optionally by tag", inputSchema: { tag: z.string().optional() } },
  async ({ tag }) =>
    text(notes.filter((n) => tag === undefined || n.tags.includes(tag)).map(({ id, title, tags }) => ({ id, title, tags }))),
);

server.registerTool(
  "get_note",
  { description: "Get a note by id", inputSchema: { id: z.number().int().min(1) } },
  async ({ id }) => {
    const note = notes.find((n) => n.id === id);
    if (!note) return { isError: true, content: [{ type: "text", text: `No note with id ${id}` }] };
    return text(note);
  },
);

await server.connect(new StdioServerTransport());
console.error("notes MCP server running on stdio");
