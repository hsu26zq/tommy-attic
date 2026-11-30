import { test, expect, mockWorkspace, openNote } from "./fixtures";

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "same code on every size"));

const YDOC = "AQnH+uOoCAAHAQ5kb2N1bWVudC1zdG9yZQMKYmxvY2tHcm91cAcAx/rjqAgAAw5ibG9ja0NvbnRhaW5lcgcAx/rjqAgBAwlwYXJhZ3JhcGgHAMf646gIAgYEAMf646gIAyRLZXB0IG9uIHRoaXMgZGV2aWNlIGZvciBvZmZsaW5lIHVzZS4oAMf646gIAg9iYWNrZ3JvdW5kQ29sb3IBdwdkZWZhdWx0KADH+uOoCAIJdGV4dENvbG9yAXcHZGVmYXVsdCgAx/rjqAgCDXRleHRBbGlnbm1lbnQBdwRsZWZ0KADH+uOoCAECaWQBdyRiYTc0NGZhZC1iOTUyLTQwNDctYTcwMi0yYjBkMzU1YjY4ZjQA";

test("a trusted device keeps pages it never opened, and opens them without the server", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/notes", (r) => r.fulfill({ json: [
    { id: "a", title: "Media demo", icon: null, parent_id: null, position: 1, updated_at: "2026-11-30T00:00:00Z" },
    { id: "c", title: "Never opened", icon: null, parent_id: null, position: 2, updated_at: "2026-11-30T00:00:00Z" },
  ] }));
  await page.route("**/api/notes/c", (r) => r.fulfill({ json: { id: "c", title: "Never opened", icon: null, parent_id: null, position: 2, content: [], markdown: "", created_at: "", updated_at: "2026-11-30T00:00:00Z", database_id: null, properties: {}, ydoc: YDOC, path: [] } }));
  await openNote(page, "a");
  // the background copy starts a few seconds after the page list loads
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("ta_offline_done") ?? "{}").c ?? null), { timeout: 20_000 }).toBe("2026-11-30T00:00:00Z");
  // now the server is gone
  await page.unroute("**/api/notes/c");
  await page.route("**/api/notes/c", (r) => r.abort());
  await page.locator(".sidebar .tree-item", { hasText: "Never opened" }).locator(".tree-title").click();
  await expect(page.getByText("Kept on this device for offline use.")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".page-title")).toHaveValue("Never opened");
});
