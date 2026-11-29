import { test, expect, mockWorkspace, openNote } from "./fixtures";

const isPhone = (name: string) => name !== "desktop";

test.describe("app", () => {
  test("opens a page and never reloads by itself", async ({ page }) => {
    await mockWorkspace(page);
    let loads = 0;
    page.on("load", () => loads++);
    const errors = await openNote(page, "a");
    await expect(page.getByText("Hello from a")).toBeVisible();
    await page.waitForTimeout(5000);
    expect(loads).toBe(1);
    expect(errors).toEqual([]);
    await expect(page.locator(".editor-crash")).toHaveCount(0);
  });

  test("switches pages from the sidebar without crashing", async ({ page }, info) => {
    await mockWorkspace(page);
    const errors = await openNote(page, "a");
    if (isPhone(info.project.name)) await page.locator(".menu-btn").first().click();
    await page.locator(".sidebar .tree-item", { hasText: "Projects" }).first().click();
    await expect(page).toHaveURL(/\/edit\/b$/);
    await expect(page.getByText("Projects page")).toBeVisible();
    expect(errors).toEqual([]);
    await expect(page.locator(".editor-crash")).toHaveCount(0);
  });

  test("typing reaches the editor", async ({ page }) => {
    await mockWorkspace(page);
    await openNote(page, "a");
    await page.getByText("Hello from a").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" and more");
    await expect(page.getByText("Hello from a and more")).toBeVisible();
  });
});
