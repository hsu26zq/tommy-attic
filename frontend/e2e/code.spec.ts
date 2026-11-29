import { test, expect, mockWorkspace, openNote, para } from "./fixtures";

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "keyboard"));

const codeText = (page: import("@playwright/test").Page) => page.locator('[data-content-type="codeBlock"] .bn-inline-content').first().innerText().then((t) => t.replace(/\n$/, ""));
async function clickCode(page: import("@playwright/test").Page) {
  const b = (await page.locator('[data-content-type="codeBlock"]').first().boundingBox())!;
  await page.mouse.click(b.x + 60, b.y + b.height / 2);
}

test("code block: brackets and quotes close themselves, Enter indents", async ({ page }) => {
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { type: "codeBlock", props: { language: "javascript" }, content: "" }] }]);
  await openNote(page, "a");
  await clickCode(page);
  await page.keyboard.type("function f(");
  expect(await codeText(page)).toBe("function f()");
  await page.keyboard.type("a"); await page.keyboard.type(")"); // typing the closer steps over it
  expect(await codeText(page)).toBe("function f(a)");
  await page.keyboard.type(" {");
  expect(await codeText(page)).toBe("function f(a) {}");
  await page.keyboard.press("Enter"); // the closer moves down, the cursor sits indented in between
  expect(await codeText(page)).toBe("function f(a) {\n  \n}");
  await page.keyboard.type('return "hi');
  expect(await codeText(page)).toBe('function f(a) {\n  return "hi"\n}');
  await page.keyboard.type('"'); await page.keyboard.type(";");
  await page.keyboard.press("Enter"); // keeps the indent
  await page.keyboard.type("x[");
  await page.keyboard.press("Backspace"); // an empty pair goes away together
  expect(await codeText(page)).toBe('function f(a) {\n  return "hi";\n  x\n}');
  await page.keyboard.type(" don't"); // an apostrophe inside a word is not a string
  expect(await codeText(page)).toContain("x don't\n");
});

test("code block: typing a bracket around selected text wraps it", async ({ page }) => {
  await mockWorkspace(page, [{ id: "a", title: "T", icon: null, parent_id: null, position: 1, content: [para("x"), { type: "codeBlock", props: { language: "javascript" }, content: "value" }] }]);
  await openNote(page, "a");
  await page.locator('[data-content-type="codeBlock"] .bn-inline-content').first().dblclick();
  await page.keyboard.type("(");
  expect(await codeText(page)).toBe("(value)");
});
