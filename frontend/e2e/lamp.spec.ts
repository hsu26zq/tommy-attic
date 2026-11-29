import { test, expect, mockWorkspace, openNote } from "./fixtures";
test("phone pull cord: one tap switches once, animates, and the cord stays attached to the top", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "phones only");
  await mockWorkspace(page); await openNote(page, "a"); await page.waitForTimeout(800);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const cord = page.locator(".lamp-pull-cord");
  expect((await cord.boundingBox())!.y).toBeLessThan(0); // starts above the screen
  await page.locator(".lamp-pull-knob").tap();
  await page.waitForTimeout(150);
  expect(await page.locator(".lamp-pull.pulled").count()).toBe(1);
  expect((await cord.boundingBox())!.y).toBeLessThan(0); // still no gap at the top while pulled down
  await page.waitForTimeout(700);
  expect(await theme()).toBe("dark"); // switched exactly once (a tap sends touch, pointer and click)
  await page.locator(".lamp-pull-knob").tap(); await page.waitForTimeout(700);
  expect(await theme()).toBe("light");
});
