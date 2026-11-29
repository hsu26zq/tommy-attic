import { test, expect, mockWorkspace, openNote, para } from "./fixtures";

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "toolbar is the same on every size"));

test("bold: the button shows a solid 'on' state and Chinese bold is really bold", async ({ page }) => {
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("我一邊聽音樂一邊讀書 English words")] }]);
  await openNote(page, "a");
  const line = page.getByText("我一邊聽音樂一邊讀書 English words");
  await line.dblclick(); await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
  const bold = page.locator(".bn-formatting-toolbar .bn-button").nth(0);
  await expect(bold).toBeVisible();
  await bold.click();
  await page.waitForTimeout(300);
  const on = await page.locator(".bn-formatting-toolbar .bn-button[data-selected]").first().evaluate((b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).color]);
  console.log("on state", on);
  // on the black bar, the "on" button is a white square with dark text
  expect(on).toEqual(["rgb(245, 245, 247)", "rgb(29, 29, 31)"]);
  const weight = await page.locator(".bn-editor strong").first().evaluate((e) => getComputedStyle(e).fontWeight);
  expect(weight).toBe("700");
  await page.waitForTimeout(1500);
  // the real bold Chinese font file was fetched and used (not the browser faking bold from regular)
  const faces = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => `${f.family} ${f.weight}`));
  console.log("loaded faces", [...new Set(faces)].join(" | "));
  expect(faces.some((f) => /Noto Serif TC.* 700/.test(f))).toBe(true);
  await page.screenshot({ path: "/tmp/bold.png", clip: { x: 380, y: 150, width: 700, height: 160 } });
});

test("red text: table cells made red can be made normal again", async ({ page }) => {
  const table = { type: "table", content: { type: "tableContent", rows: [{ cells: ["one", "two"] }, { cells: ["three", "four"] }] } };
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), table as never] }]);
  await openNote(page, "a");
  // drag across two cells to select them as cells
  const a = (await page.getByText("one", { exact: true }).boundingBox())!;
  const b = (await page.getByText("three", { exact: true }).boundingBox())!;
  await page.mouse.move(a.x + 5, a.y + 5); await page.mouse.down();
  await page.mouse.move(b.x + 10, b.y + 8, { steps: 6 }); await page.mouse.up();
  const red = page.locator(".bn-formatting-toolbar .red-text-btn");
  await expect(red).toBeVisible();
  await red.click(); await page.waitForTimeout(250);
  const color = () => page.getByText("one", { exact: true }).evaluate((e) => getComputedStyle(e).color);
  const redColor = await color();
  expect(redColor).not.toBe("rgb(31, 31, 31)");
  await expect(red).toHaveAttribute("data-selected", /.*/); // shows as on
  await red.click(); await page.waitForTimeout(250);
  expect(await color()).not.toBe(redColor); // and comes off again
});
