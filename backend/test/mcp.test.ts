import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = mkdtempSync(join(tmpdir(), "ta-mcp-"));
process.env.DATA_DIR = join(root, "data");
process.env.BACKUP_DIR = join(root, "backups");
process.env.XDG_CONFIG_HOME = join(root, "config");
process.env.TA_KEYSTORE = "file";
process.env.PORT = "0";

describe("AI access (MCP)", () => {
  it("search, read, create and append through the MCP endpoint, with read-only and write keys", async () => {
    const { startKeys } = await import("../src/store/keys.js");
    startKeys();
    const { db } = await import("../src/local/db.js");
    await db.from("notes").insert({ title: "Kyoto trip", markdown: "# Plan\n\nTemples in the morning.\n\n# Food\n\nTofu in Arashiyama." });
    const ai = await import("../src/store/ai.js");
    const read = ai.createKey("Claude (read)", false).key;
    const write = ai.createKey("Claude (write)", true).key;
    const { handleMcp } = await import("../src/mcp.js");
    const { createServer } = await import("node:http");
    const srv = createServer((req, res) => void handleMcp(req, res));
    await new Promise<void>((r) => srv.listen(0, r));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/mcp`;
    let n = 0;
    const call = async (key: string, method: string, params: unknown) => {
      const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
      return { status: r.status, json: (await r.json()) as { result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean }; error?: unknown } };
    };
    const tool = async (key: string, name: string, args: unknown) => {
      const r = await call(key, "tools/call", { name, arguments: args });
      return r.json.result?.content?.[0]?.text ?? JSON.stringify(r.json);
    };

    expect((await fetch(url, { method: "POST", body: "{}" })).status).toBe(401); // no key, no entry

    const ro = await call(read, "tools/list", {});
    const names = ro.json.result!.tools!.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["search_pages", "read_page", "list_pages", "list_files"]));
    expect(names).not.toContain("create_page"); // read-only key can't write
    expect((await call(write, "tools/list", {})).json.result!.tools!.map((t) => t.name)).toEqual(expect.arrayContaining(["create_page", "append_to_page"]));

    const hits = JSON.parse(await tool(read, "search_pages", { query: "Arashiyama" }));
    expect(hits[0].title).toBe("Kyoto trip");
    const food = JSON.parse(await tool(read, "read_page", { id: hits[0].id, section: "Food" }));
    expect(food.markdown).toContain("Tofu");
    expect(food.markdown).not.toContain("Temples");

    const made = JSON.parse(await tool(write, "create_page", { title: "Packing list", markdown: "## Bring\n\n- passport\n- charger" }));
    const page = JSON.parse(await tool(read, "read_page", { id: made.id }));
    expect(page.title).toBe("Packing list");
    expect(page.markdown).toContain("passport");

    await tool(write, "append_to_page", { id: made.id, markdown: "- umbrella" });
    expect(JSON.parse(await tool(read, "read_page", { id: made.id })).markdown).toContain("umbrella");
    // the live-sync document holds the new text too (what the editor shows)
    const { sqlite } = await import("../src/local/db.js");
    const Y = await import("yjs");
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from((sqlite.prepare("SELECT ydoc FROM items WHERE id = ?").get(made.id) as { ydoc: string }).ydoc, "base64"));
    const xml = doc.getXmlFragment("document-store").toString();
    expect(xml).toContain("umbrella");
    expect(xml).toContain("passport");
    expect(xml).toMatch(/level="1"/); // one heading size, like the app
    srv.close();
  }, 60_000);
});
