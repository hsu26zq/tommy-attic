import { test, expect, mockWorkspace, openNote } from "./fixtures";

test("videos play inside the page on iPhone (not fullscreen)", async ({ page }) => {
  await mockWorkspace(page);
  await openNote(page, "a");
  const video = page.locator(".bn-editor video").first();
  await expect(video).toHaveAttribute("playsinline", "");
  await expect(video).toHaveAttribute("contenteditable", "false");
});
