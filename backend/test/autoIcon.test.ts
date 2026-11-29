import { describe, expect, it } from "vitest";
import { autoIcon } from "../src/autoIcon";

const para = (text: string) => ({ type: "paragraph", content: text });

describe("autoIcon", () => {
  it("picks a clear topic from the title", () => {
    expect(autoIcon("Gym workout", "squat and bench reps", [])).toBe("💪");
  });

  it("reads Chinese and Japanese words", () => {
    expect(autoIcon("食譜", "材料 做法", [])).toBe("🍳");
    expect(autoIcon("日本語の文法", "", [])).toBe("🇯🇵");
  });

  it("matches English as whole words only", () => {
    // "cat" inside "category" must not count as a pet
    expect(autoIcon("Category list", "category category", [para("category")])).not.toBe("🐾");
  });

  it("falls back to what the page holds when no topic wins", () => {
    expect(autoIcon("Untitled", "", [{ type: "pdf" }])).toBe("📄");
    expect(autoIcon("Untitled", "", [{ type: "database" }])).toBe("📊");
    expect(autoIcon("Untitled", "", [{ type: "drawing" }])).toBe("✏️");
  });

  it("gives a plain note mark to a page with words but no topic", () => {
    expect(autoIcon("Zebra quokka", "lorem ipsum", [para("lorem ipsum")])).toBe("📝");
  });

  it("gives no icon to a completely empty page", () => {
    expect(autoIcon("", "", [])).toBeNull();
    expect(autoIcon("Untitled", "", [para("")])).toBeNull();
  });

  it("does not let one repeated word decide on its own", () => {
    const spam = Array(50).fill("coffee").join(" ");
    expect(autoIcon("Recipe for cake", `${spam} oven bake ingredients`, [])).toBe("🍳");
  });
});
