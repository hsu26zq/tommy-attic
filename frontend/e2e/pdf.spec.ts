import { test, expect, mockWorkspace, openNote, para, lines } from "./fixtures";

const tap = async (loc: import("@playwright/test").Locator, phone: boolean) => (phone ? loc.tap() : loc.click());

test.describe("pdf", () => {
  test("minimises to a file icon with its name and opens back up", async ({ page }, info) => {
    const phone = info.project.name !== "desktop";
    await mockWorkspace(page);
    await openNote(page, "a");
    await expect(page.locator(".pdf-page")).toHaveCount(3, { timeout: 20_000 });

    await tap(page.locator(".pdf-viewer .pdf-icon"), phone);
    await expect(page.locator(".pdf-desk-icon")).toBeVisible();
    await expect(page.locator(".pdf-desk-name")).toHaveText("Quarterly report 2026.pdf");
    await expect(page.locator(".pdf-viewer")).toHaveCount(0);

    await tap(page.locator(".pdf-desk-icon"), phone);
    await expect(page.locator(".pdf-page")).toHaveCount(3, { timeout: 20_000 });
  });

  test("the file icon stays light in dark mode", async ({ page }) => {
    await mockWorkspace(page);
    await openNote(page, "a");
    await page.locator(".pdf-viewer .pdf-icon").click();
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    const fill = await page.locator(".pdf-desk-paper").evaluate((el) => getComputedStyle(el).fill);
    expect(fill).toBe("rgb(255, 255, 255)");
  });

  test("clicking or double-clicking the PDF does not jump to the first line", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "mouse only");
    await mockWorkspace(page, [{ id: "a", title: "Long", icon: null, parent_id: null, position: 1, content: [para("First line"), ...lines(30), { type: "pdf", props: { url: "/sample.pdf", name: "x.pdf" } }] }]);
    await page.setViewportSize({ width: 1280, height: 500 });
    await openNote(page, "a");
    const first = page.locator(".pdf-page").first();
    await expect(first).toBeVisible({ timeout: 20_000 });
    await first.scrollIntoViewIfNeeded();
    const top = async () => Math.round((await first.boundingBox())!.y);
    const before = await top();
    const box = (await first.boundingBox())!;
    await page.mouse.click(box.x + 200, box.y + 150);
    await page.waitForTimeout(400);
    expect(await top()).toBe(before);
    await page.mouse.dblclick(box.x + 200, box.y + 150);
    await page.waitForTimeout(400);
    expect(await top()).toBe(before);
  });

  test("Open makes exactly one new tab", async ({ page, context }, info) => {
    const phone = info.project.name !== "desktop";
    await mockWorkspace(page);
    await openNote(page, "a");
    let tabs = 0;
    context.on("page", () => tabs++);
    await tap(page.locator(".pdf-win a"), phone);
    await page.waitForTimeout(1500);
    expect(tabs).toBe(1);
  });

  test("zoom buttons change the zoom and the % resets it", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "same code on every size");
    await mockWorkspace(page);
    await openNote(page, "a");
    await page.locator(".pdf-zoom button").last().click();
    await expect(page.locator(".pdf-zoom-pct")).toHaveText("125%");
    await page.locator(".pdf-zoom-pct").click();
    await expect(page.locator(".pdf-zoom-pct")).toHaveText("100%");
  });
});
