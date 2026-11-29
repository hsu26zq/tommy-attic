import { test as base, expect, type Page } from "@playwright/test";
import path from "node:path";

// A signed-in workspace with the backend mocked: every /api call is answered here, so tests are
// fast, repeatable and never touch real data.

export type Note = { id: string; title: string; icon: string | null; parent_id: string | null; position: number; content?: unknown[] };

const SUPABASE_REF = "fsjxyrfozzgmaebulfmo";
const PDF = path.join(__dirname, "assets", "sample.pdf");

export const para = (text: string) => ({ type: "paragraph", content: text });
export const lines = (n: number) => Array.from({ length: n }, (_, i) => para(`Line ${i + 1}`));

export const defaultNotes = (): Note[] => [
  { id: "a", title: "Media demo", icon: null, parent_id: null, position: 1, content: [para("Hello from a"), { type: "pdf", props: { url: "/sample.pdf", name: "Quarterly report 2026.pdf", collapsed: false } }, { type: "video", props: { url: "/clip.mp4" } }] },
  { id: "b", title: "Projects", icon: null, parent_id: null, position: 2, content: [para("Projects page")] },
  { id: "c", title: "Ideas", icon: null, parent_id: "b", position: 1, content: [para("Ideas page")] },
];

export async function mockWorkspace(page: Page, notes: Note[] = defaultNotes()) {
  const patches: unknown[] = [];
  await page.addInitScript((ref) => {
    localStorage.setItem("ta_trusted", "1");
    const exp = Math.floor(Date.now() / 1000) + 36000;
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({ access_token: "a.b.c", expires_at: exp, expires_in: 36000, refresh_token: "r", token_type: "bearer", user: { id: "u1", email: "test@example.com" } }));
  }, SUPABASE_REF);
  // nothing leaves the test: Supabase, the live-sync server and any other outside call are cut off
  await page.route(/supabase\.co|onrender\.com/, (r) => r.abort());
  await page.routeWebSocket(/.*/, () => {}); // live sync is not part of these tests: accept and stay silent
  await page.route("**/sample.pdf", (r) => r.fulfill({ path: PDF, contentType: "application/pdf" }));
  await page.route("**/clip.mp4", (r) => r.fulfill({ status: 200, contentType: "video/mp4", body: "" }));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace(/^\/api/, "");
    const json = (d: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(d) });
    if (req.method() !== "GET") {
      patches.push({ method: req.method(), path: p, body: req.postData() });
      return json({});
    }
    if (p === "/notes") return json(notes.map(({ content, ...n }) => ({ ...n, is_public: false, slug: null, pinned: false, wide: false })));
    if (p === "/notes/trash") return json([]);
    if (p === "/devices/me") return json({ trusted: true, device: { approved: true } });
    if (p.endsWith("/backlinks")) return json([]);
    const m = p.match(/^\/notes\/([\w-]+)$/);
    const n = m && notes.find((x) => x.id === m[1]);
    if (n) return json({ ...n, content: n.content ?? [], markdown: "", created_at: "", database_id: null, properties: {}, ydoc: null, path: [], is_public: false, slug: null });
    return json([]);
  });
  return { patches };
}

// Collect page crashes and editor crashes; tests assert there are none.
export async function openNote(page: Page, id: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().startsWith("[editor]")) errors.push(m.text());
  });
  await page.goto(`/edit/${id}`);
  await page.waitForSelector(".bn-editor", { timeout: 30_000 });
  return errors;
}

export const test = base;
export { expect };
