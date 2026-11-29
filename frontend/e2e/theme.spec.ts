import { test, expect, mockWorkspace, openNote } from "./fixtures";

test("the lamp switches dark / light, tells the browser bars, and remembers it", async ({ page }, info) => {
  const phone = info.project.name !== "desktop";
  await mockWorkspace(page);
  await openNote(page, "a");
  const state = () =>
    page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      bar: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
      bg: getComputedStyle(document.documentElement).backgroundColor,
    }));
  expect((await state()).theme).toBe("light");

  if (phone) await page.locator(".lamp-pull").tap();
  else await page.locator(".lamp").click({ force: true });
  await expect.poll(async () => (await state()).theme).toBe("dark");
  expect(await state()).toMatchObject({ bar: "#000000", bg: "rgb(0, 0, 0)" });

  await page.reload();
  await page.waitForSelector(".bn-editor");
  expect((await state()).theme).toBe("dark");
});
