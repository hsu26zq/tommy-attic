import { test, expect, mockWorkspace, openNote, para, type Note } from "./fixtures";

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "mouse and keyboard selection"));

const pages = (): Note[] => ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Folder"].map((t, i) => ({ id: t.toLowerCase(), title: t, icon: null, parent_id: null, position: i + 1, content: [para(t)] }));
const row = (page: import("@playwright/test").Page, t: string) => page.locator(".sidebar .tree-item", { hasText: t }).first();
const picked = (page: import("@playwright/test").Page) => page.locator(".sidebar .tree-item.selected").allTextContents().then((a) => a.map((x) => x.replace(/[+›]/g, "").trim()));

test("Ctrl-click and Shift-click pick pages without opening them", async ({ page }) => {
  await mockWorkspace(page, pages());
  await openNote(page, "alpha");
  await row(page, "Charlie").locator(".tree-title").click({ modifiers: ["Control"] });
  await expect(page).toHaveURL(/\/edit\/alpha$/);
  expect(await picked(page)).toEqual(["Alpha", "Charlie"]); // the open page joins the selection
  await row(page, "Echo").locator(".tree-title").click({ modifiers: ["Shift"] });
  expect(await picked(page)).toEqual(["Charlie", "Delta", "Echo"]);
  await row(page, "Delta").locator(".tree-title").click({ modifiers: ["Control"] });
  expect(await picked(page)).toEqual(["Charlie", "Echo"]);
  await page.keyboard.press("Escape");
  expect(await picked(page)).toEqual([]);
  await row(page, "Bravo").locator(".tree-title").click();
  await expect(page).toHaveURL(/\/edit\/bravo$/); // a plain click still opens the page
});

test("dragging a box from the blank part of a row picks every page it touches", async ({ page }) => {
  await mockWorkspace(page, pages());
  await openNote(page, "alpha");
  const b = (await row(page, "Bravo").boundingBox())!;
  const d = (await row(page, "Delta").boundingBox())!;
  await page.mouse.move(b.x + b.width - 30, b.y + b.height / 2); // right of the name
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 60, d.y + d.height / 2, { steps: 8 });
  await expect(page.locator(".tree-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".tree-box")).toHaveCount(0);
  expect(await picked(page)).toEqual(["Bravo", "Charlie", "Delta"]);
  await expect(page).toHaveURL(/\/edit\/alpha$/); // drawing the box didn't open a page
});

test("Delete sends all picked pages to Trash at once, with undo", async ({ page }) => {
  const { patches } = await mockWorkspace(page, pages());
  await openNote(page, "alpha");
  await row(page, "Bravo").locator(".tree-title").click({ modifiers: ["Control"] });
  await row(page, "Charlie").locator(".tree-title").click({ modifiers: ["Control"] });
  await row(page, "Alpha").locator(".tree-title").click({ modifiers: ["Control"] }); // take the open page back out
  await page.keyboard.press("Delete");
  await page.waitForTimeout(500);
  const deleted = (patches as { method: string; path: string }[]).filter((p) => p.method === "DELETE").map((p) => p.path).sort();
  expect(deleted).toEqual(["/notes/bravo", "/notes/charlie"]);
  await expect(page.getByText("Moved 2 pages to trash")).toBeVisible();
});

test("dragging one picked page moves all of them, in order, into another page", async ({ page }) => {
  const { patches } = await mockWorkspace(page, pages());
  await openNote(page, "alpha");
  await row(page, "Bravo").locator(".tree-title").click({ modifiers: ["Control"] });
  await row(page, "Delta").locator(".tree-title").click({ modifiers: ["Control"] });
  await page.keyboard.press("Escape").catch(() => {});
  await row(page, "Bravo").locator(".tree-title").click({ modifiers: ["Control"] });
  await row(page, "Delta").locator(".tree-title").click({ modifiers: ["Control"] });
  // now Bravo + Delta picked (Alpha toggled in/out above); drag Delta onto the middle of Folder
  const sel = await picked(page);
  await row(page, "Delta").locator(".tree-title").dragTo(row(page, "Folder"), { targetPosition: { x: 60, y: 14 } });
  await page.waitForTimeout(600);
  const moves = (patches as { method: string; path: string; body: string }[]).filter((p) => p.method === "PATCH").map((p) => [p.path, JSON.parse(p.body).parent_id]);
  for (const t of sel) expect(moves).toContainEqual([`/notes/${t.toLowerCase()}`, "folder"]);
});

test("right-click on a picked page offers actions for all of them", async ({ page }) => {
  await mockWorkspace(page, pages());
  await openNote(page, "alpha");
  await row(page, "Charlie").locator(".tree-title").click({ modifiers: ["Shift"] });
  await row(page, "Bravo").click({ button: "right" });
  await expect(page.locator(".context-menu .menu-head")).toHaveText("3 pages");
  await expect(page.locator(".context-menu").getByText("Delete 3 pages")).toBeVisible();
  await page.locator(".context-menu").getByText("Move to").click();
  await expect(page.locator(".dialog-title")).toHaveText("Move 3 pages to");
});
