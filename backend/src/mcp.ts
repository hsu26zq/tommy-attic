import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { appendToPage, createPage, keyFor, listFiles, listPages, readPage, searchPages } from "./store/ai.js";

// The AI door (design §11): an MCP endpoint at /api/mcp. Claude, ChatGPT and other MCP apps connect with
// a key from Settings → AI access. Read-only keys can search and read; write keys can also add pages and text.
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });

function build(canWrite: boolean) {
  const mcp = new McpServer({ name: "tommy-attic", version: "1.0.0" });
  mcp.registerTool("search_pages", { description: "Search your notes by words. Returns matching pages with a snippet.", inputSchema: { query: z.string(), limit: z.number().int().min(1).max(50).optional() } }, async ({ query, limit }) => text(searchPages(query, limit ?? 20)));
  mcp.registerTool("list_pages", { description: "List pages. With parent_id: pages inside that page. With parent_id null: top-level pages. Without it: most recently changed.", inputSchema: { parent_id: z.string().nullable().optional(), limit: z.number().int().min(1).max(500).optional() } }, async ({ parent_id, limit }) => text(listPages(parent_id, limit ?? 100)));
  mcp.registerTool("read_page", { description: "Read a page as markdown, with the pages inside it. Optional section: only the part under the heading that matches.", inputSchema: { id: z.string(), section: z.string().optional() } }, async ({ id, section }) => {
    const p = readPage(id, section);
    return p ? text(p) : { ...text("Page not found"), isError: true };
  });
  mcp.registerTool("list_files", { description: "List uploaded files (name, type, size).", inputSchema: { limit: z.number().int().min(1).max(500).optional() } }, async ({ limit }) => text(listFiles(limit ?? 100)));
  if (canWrite) {
    mcp.registerTool("create_page", { description: "Create a new page from markdown. Optional parent_id puts it inside another page.", inputSchema: { title: z.string(), markdown: z.string().optional(), parent_id: z.string().nullable().optional() } }, async ({ title, markdown, parent_id }) => text(await createPage(title, markdown ?? "", parent_id ?? null)));
    mcp.registerTool("append_to_page", { description: "Add markdown to the end of a page. Shows up live on open devices.", inputSchema: { id: z.string(), markdown: z.string() } }, async ({ id, markdown }) => text(await appendToPage(id, markdown)));
  }
  return mcp;
}

async function body(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 4 * 1024 * 1024) throw new Error("Request too large");
    parts.push(c as Buffer);
  }
  const s = Buffer.concat(parts).toString("utf8");
  return s ? JSON.parse(s) : undefined;
}

export async function handleMcp(req: IncomingMessage, res: ServerResponse) {
  const auth = req.headers.authorization ?? "";
  const key = keyFor(auth.startsWith("Bearer ") ? auth.slice(7) : "");
  if (!key) {
    res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="tommy-attic"' });
    return res.end(JSON.stringify({ error: "Use an AI access key from Settings" }));
  }
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST" });
    return res.end();
  }
  try {
    const parsed = await body(req);
    const server = build(key.canWrite);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, parsed);
  } catch (e) {
    if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
}
