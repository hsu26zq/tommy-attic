import { test, expect, mockWorkspace, openNote, para, lines } from "./fixtures";

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "mouse"));

test("formatting bar is black, a style that's on is a white square", async ({ page }) => {
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("Some words to style")] }]);
  await openNote(page, "a");
  await page.getByText("Some words to style").dblclick();
  const bar = page.locator(".bn-formatting-toolbar");
  await expect(bar).toBeVisible();
  expect(await bar.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(29, 29, 31)");
  const b = bar.locator(".bn-button").first();
  expect(await b.evaluate((e) => getComputedStyle(e).color)).toBe("rgb(245, 245, 247)");
  await b.click(); await page.waitForTimeout(200);
  const on = bar.locator(".bn-button[data-selected]").first();
  expect(await on.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color])).toEqual(["rgb(245, 245, 247)", "rgb(29, 29, 31)"]);
  await page.screenshot({ path: "/tmp/toolbar.png", clip: { x: 380, y: 150, width: 600, height: 140 } });
});

test("width handles stay at the block's middle while scrolling", async ({ page }) => {
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [...lines(12), { type: "video", props: { url: "/clip.mp4" } }, ...lines(30)] }]);
  await page.setViewportSize({ width: 1280, height: 700 });
  await openNote(page, "a");
  const v = page.locator('[data-content-type="video"]').first();
  await v.scrollIntoViewIfNeeded();
  const vb = (await v.boundingBox())!;
  await page.mouse.move(vb.x + 30, vb.y + vb.height / 2); await page.waitForTimeout(200);
  const mid = async () => { const r = (await v.boundingBox())!; return r.y + r.height / 2; };
  const handleMid = async () => { const h = (await page.locator(".bw-handle").first().boundingBox())!; return h.y + h.height / 2; };
  expect(Math.abs((await handleMid()) - (await mid()))).toBeLessThan(4);
  await page.mouse.wheel(0, 60); await page.waitForTimeout(250);
  expect(Math.abs((await handleMid()) - (await mid()))).toBeLessThan(4); // moved with the block
});

test("the drag/add handle sits at the page edge, and moves left with a block widened past it", async ({ page }) => {
  await mockWorkspace(page);
  await page.route("**/api/notes/a", (r) => r.fulfill({ json: { id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("Plain line"), { id: "P", type: "pdf", props: { url: "/sample.pdf", name: "x.pdf" } }], markdown: "", created_at: "", database_id: null, properties: { __widths: { P: 1.5 } }, ydoc: null, path: [] } }));
  await openNote(page, "a"); await page.waitForTimeout(1200);
  const pageLeft = (await page.locator(".bn-editor").boundingBox())!.x;
  const handleX = async () => { await page.waitForTimeout(400); return (await page.locator(".dot-plus-wrap").first().boundingBox())!.x; };
  const t = (await page.getByText("Plain line").boundingBox())!;
  await page.mouse.move(t.x + 5, t.y + 5);
  const normal = await handleX();
  expect(normal).toBeLessThan(pageLeft);
  expect(pageLeft - normal).toBeLessThan(40); // just left of the page edge
  const pdf = (await page.locator(".pdf-viewer").boundingBox())!;
  await page.mouse.move(pdf.x + pdf.width / 2, pdf.y + 60);
  const wide = await handleX();
  expect(wide).toBeLessThan(pdf.x); // left of the widened PDF, not on top of it
  expect(pdf.x - wide).toBeLessThan(40);
});

test("double-clicking a width handle puts the block back to its normal width", async ({ page }) => {
  const { patches } = await mockWorkspace(page);
  await page.route("**/api/notes/a", (r) => r.fulfill({ json: { id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { id: "V", type: "video", props: { url: "/clip.mp4" } }], markdown: "", created_at: "", database_id: null, properties: { __widths: { V: 1.5 } }, ydoc: null, path: [] } }));
  await openNote(page, "a"); await page.waitForTimeout(1200);
  const v = page.locator('[data-content-type="video"]').first();
  const pageW = (await page.locator(".bn-editor").boundingBox())!.width;
  const b = (await v.boundingBox())!;
  expect(b.width).toBeGreaterThan(pageW * 1.3);
  await page.mouse.move(b.x + 40, b.y + b.height / 2); await page.waitForTimeout(200);
  await page.locator(".bw-handle").nth(1).dblclick();
  await page.waitForTimeout(500);
  expect(Math.abs((await v.boundingBox())!.width - pageW)).toBeLessThan(3);
  const saved = (patches as { method: string; body: string }[]).filter((p) => p.method === "PATCH").map((p) => JSON.parse(p.body)).at(-1);
  expect(saved?.properties?.__widths?.V).toBeUndefined();
});
