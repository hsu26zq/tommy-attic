import { test, expect, mockWorkspace, openNote, para } from "./fixtures";
test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "width handles and edge bars are for mouse use"));
const table = { type: "table", content: { type: "tableContent", rows: Array.from({ length: 4 }, (_, r) => ({ cells: ["English", "中文", "日本語", "Reading"].map((c) => `${c}${r}`) })) } };
for (const widths of [{}, { T: 1.75 }]) test(`table ${JSON.stringify(widths)}`, async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/notes/a", (r) => r.fulfill({ json: { id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { id: "T", ...table }, para("after")], markdown: "", created_at: "", database_id: null, properties: { __widths: widths }, ydoc: null, path: [] } }));
  await openNote(page, "a"); await page.waitForTimeout(1500);
  const g = await page.evaluate(() => {
    const R = (s: string) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; };
    return { content: R('[data-content-type="table"]'), table: R('[data-content-type="table"] table'), page: R(".bn-editor") };
  });
  const b = await page.locator('[data-content-type="table"] table').boundingBox();
  await page.mouse.move(b!.x + 20, b!.y + 20); await page.waitForTimeout(300);
  const h = await page.locator(".bw-handle").evaluateAll((hs) => hs.map((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().right)]));
  console.log(JSON.stringify(widths), JSON.stringify(g), "handles", JSON.stringify(h));
  await page.screenshot({ path: `/tmp/tbl-${Object.keys(widths).length}.png` });
  // handles hug the table: left just before it, right just after it (and its add-column strip)
  expect(Math.abs(h[0][1] - g.table[0])).toBeLessThan(20);
  expect(h[1][0] - g.table[1]).toBeGreaterThanOrEqual(0);
  expect(h[1][0] - g.table[1]).toBeLessThan(40);
  if (Object.keys(widths).length) expect(g.table[1] - g.table[0]).toBeGreaterThan((g.page[1] - g.page[0]) * 1.4); // widened table really is wider (capped by the window)
  else expect(g.content[1]).toBeLessThanOrEqual(g.page[1] + 1); // a normal table's box stays inside the page
});
test("dragging the table's right handle widens the table", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/notes/a", (r) => r.fulfill({ json: { id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { id: "T", ...table }], markdown: "", created_at: "", database_id: null, properties: {}, ydoc: null, path: [] } }));
  await openNote(page, "a"); await page.waitForTimeout(1500);
  const t = page.locator('[data-content-type="table"] table');
  const w0 = (await t.boundingBox())!.width;
  const b = (await t.boundingBox())!;
  await page.mouse.move(b.x + 20, b.y + 20); await page.waitForTimeout(200);
  const hb = (await page.locator(".bw-handle").nth(1).boundingBox())!;
  await page.mouse.move(hb.x + 3, hb.y + 10); await page.mouse.down();
  await page.mouse.move(hb.x + 160, hb.y + 10, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(400);
  const w1 = (await t.boundingBox())!.width;
  console.log("table width", Math.round(w0), "→", Math.round(w1));
  expect(w1).toBeGreaterThan(w0 + 100);
});

test("dragging the table corner shows both the bottom and the right bar, and adds rows and columns", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/notes/a", (r) => r.fulfill({ json: { id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { id: "T", ...table }], markdown: "", created_at: "", database_id: null, properties: {}, ydoc: null, path: [] } }));
  await openNote(page, "a"); await page.waitForTimeout(1500);
  const t = page.locator('[data-content-type="table"] table');
  const b = (await t.boundingBox())!;
  await page.mouse.move(b.x + b.width - 10, b.y + b.height - 10); await page.waitForTimeout(300);
  const c = (await page.locator(".tbl-corner").boundingBox())!;
  await page.mouse.move(c.x + 7, c.y + 7); await page.mouse.down();
  await page.mouse.move(c.x + 150, c.y + 100, { steps: 10 }); await page.waitForTimeout(200);
  await expect(page.locator(".tbl-edge-rows.dragging")).toBeVisible();
  const ghost = page.locator(".tbl-ghost-cols");
  await expect(ghost).toBeVisible();
  const g = (await ghost.boundingBox())!;
  const t2 = (await t.boundingBox())!;
  await page.screenshot({ path: "/tmp/tbl-corner.png" });
  expect(Math.abs(g.x - (t2.x + t2.width))).toBeLessThan(24); // right next to the table
  expect(Math.abs(g.height - t2.height)).toBeLessThan(4); // as tall as the table
  await page.mouse.up();
  const cells = await page.evaluate(() => { const r = document.querySelectorAll('[data-content-type="table"] tr'); return [r.length, r[0].children.length]; });
  expect(cells[0]).toBeGreaterThan(4);
  expect(cells[1]).toBeGreaterThan(4);
});
