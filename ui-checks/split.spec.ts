// The two panes, driven with a real pointer and keyboard.

import { expect, type Locator, type Page, test } from "@playwright/test";

import type { Scenario } from "./scenario";

const lines = (line: string) => Array.from({ length: 100 }, (_, i) => `${line} ${i}`).join("\n");
const A = { path: "/a.txt", content: lines("alpha") };
const B = { path: "/b.txt", content: lines("beta") };

async function open(page: Page, tabs: Scenario["tabs"]): Promise<Error[]> {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.addInitScript((given) => (window.scenario = given), {
    theme: "light",
    tabs,
  } satisfies Scenario);
  await page.setViewportSize({ width: 900, height: 500 });
  await page.goto("/");
  await expect(page.locator("#status .status-views")).toBeVisible();
  return errors;
}

const pane = (page: Page, index: 0 | 1) => page.locator(`[data-pane='${index}']`);
const text = (page: Page, index: 0 | 1) => pane(page, index).locator(".editor .cm-content");
const titles = (page: Page, index: 0 | 1) => pane(page, index).locator(".tab-title");
const menu = (page: Page, id: string) => page.evaluate((command) => window.menu(command), id);

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`not on screen: ${String(locator)}`);
  return found;
}

test("unsaved text survives a move across and back, and can be undone", async ({ page }) => {
  const errors = await open(page, [A, B]);
  await text(page, 0).locator(".cm-line").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");

  await menu(page, "split_right");
  await expect(titles(page, 0)).toHaveText(["b.txt"]);
  await expect(titles(page, 1)).toHaveText(["a.txt"]);
  await expect(text(page, 0)).toContainText("beta 0");
  await expect(text(page, 1)).toContainText("alpha 0 typed");
  const [left, right] = [await box(pane(page, 0)), await box(pane(page, 1))];
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(right.x + right.width).toBeLessThanOrEqual(900);

  await menu(page, "move_to_other_pane");
  await expect(pane(page, 1)).toBeHidden();
  await expect(text(page, 0)).toContainText("alpha 0 typed");
  await menu(page, "undo");
  await expect(text(page, 0)).not.toContainText("typed");
  expect(errors).toEqual([]);
});

test("a click in the other pane puts the cursor there", async ({ page }) => {
  const errors = await open(page, [A, { ...B, pane: 1 }]);
  await expect(pane(page, 0)).toHaveClass(/focused/);
  await text(page, 1).locator(".cm-line").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await expect(pane(page, 1)).toHaveClass(/focused/);
  await expect(text(page, 1).locator(".cm-line").nth(2)).toHaveText("beta 2!");
  await expect(text(page, 0)).not.toContainText("!");

  await menu(page, "focus_other_pane");
  await page.keyboard.type("?");
  await expect(text(page, 0)).toContainText("?");
  expect(errors).toEqual([]);
});

test("one click closes a tab of the pane without the focus", async ({ page }) => {
  const errors = await open(page, [A, { ...B, pane: 1 }]);
  await pane(page, 1).locator(".tab-close").click();
  await expect(pane(page, 1)).toBeHidden();
  await expect(titles(page, 0)).toHaveText(["a.txt"]);
  expect(errors).toEqual([]);
});

test("the divider resizes the panes, side by side or stacked", async ({ page }) => {
  const errors = await open(page, [A, { ...B, pane: 1 }]);
  const drag = async (dx: number, dy: number) => {
    const at = await box(page.locator("#divider"));
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  const width = (await box(pane(page, 0))).width;
  await drag(120, 0);
  expect((await box(pane(page, 0))).width).toBeGreaterThan(width + 90);

  await menu(page, "split_down");
  const [top, bottom] = [await box(pane(page, 0)), await box(pane(page, 1))];
  expect(bottom.y).toBeGreaterThanOrEqual(top.y + top.height);
  await drag(0, 80);
  expect((await box(pane(page, 0))).height).toBeGreaterThan(top.height + 50);
  const status = await box(page.locator("#status"));
  expect(status.y + status.height).toBeLessThanOrEqual(500);
  expect(errors).toEqual([]);
});

test("a preview stays beside the text, and its bar answers one click", async ({ page }) => {
  const errors = await open(page, [
    A,
    { path: "/c.md", content: "# Title\n\nbody", markdownMode: "preview", pane: 1 },
  ]);
  const preview = pane(page, 1).locator(".preview");
  await expect(preview.locator("h1")).toHaveText("Title");
  await expect(pane(page, 0)).toHaveClass(/focused/);
  await pane(page, 1).locator(".markdown-modes [data-mode='source']").click();
  await expect(preview).toBeHidden();
  await expect(text(page, 1)).toContainText("# Title");
  await expect(pane(page, 1)).toHaveClass(/focused/);
  expect(errors).toEqual([]);
});

async function drag(page: Page, from: Locator, to: Locator, at = 0.5): Promise<void> {
  const [start, end] = [await box(from), await box(to)];
  await page.mouse.move(start.x + 20, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width * at, end.y + end.height / 2, { steps: 5 });
  await page.mouse.up();
}

test("tabs are dragged along a bar, to the other pane and back", async ({ page }) => {
  const C = { path: "/c.txt", content: "gamma" };
  const errors = await open(page, [A, B, { ...C, pane: 1 }]);
  const tab = (index: 0 | 1, name: string) => pane(page, index).locator(".tab", { hasText: name });

  await drag(page, tab(0, "b.txt"), tab(0, "a.txt"), 0.2);
  await expect(titles(page, 0)).toHaveText(["b.txt", "a.txt"]);

  await text(page, 0).locator(".cm-line").first().click();
  await page.keyboard.type("unsaved ");
  await drag(page, tab(0, "b.txt"), pane(page, 1).locator(".editor"));
  await expect(titles(page, 1)).toHaveText(["c.txt", "b.txt"]);
  await expect(text(page, 1)).toContainText("beta 0unsaved");

  await drag(page, tab(1, "c.txt"), tab(0, "a.txt"), 0.2);
  await expect(titles(page, 0)).toHaveText(["c.txt", "a.txt"]);
  await drag(page, tab(1, "b.txt"), pane(page, 0).locator(".editor"));
  await expect(pane(page, 1)).toBeHidden();
  await expect(titles(page, 0)).toHaveText(["c.txt", "a.txt", "b.txt"]);
  await expect(text(page, 0)).toContainText("beta 0unsaved");
  await expect(page.locator("body")).not.toHaveClass(/dragging-tab/);
  expect(errors).toEqual([]);
});

test("Escape gives up a drag, and a press without one still selects", async ({ page }) => {
  const errors = await open(page, [A, B]);
  const second = pane(page, 0).locator(".tab", { hasText: "b.txt" });
  await second.click();
  await expect(text(page, 0)).toContainText("beta 0");

  const at = await box(second);
  await page.mouse.move(at.x + 20, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(2 + at.x - at.width, at.y + at.height / 2, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(titles(page, 0)).toHaveText(["a.txt", "b.txt"]);
  await expect(page.locator(".drop-before")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("one file in both panes: one text, one undo history", async ({ page }) => {
  const errors = await open(page, [A]);
  const line = (index: 0 | 1, at: number) => text(page, index).locator(".cm-line").nth(at);
  const type = async (index: 0 | 1, at: number, words: string) => {
    await line(index, at).click();
    await page.keyboard.press("End");
    await page.keyboard.type(words);
  };

  await type(0, 0, " first");
  await menu(page, "open_in_both_panes");
  await expect(line(1, 0)).toHaveText("alpha 0 first");
  await type(1, 1, " right");
  await type(0, 2, " left");
  for (const index of [0, 1] as const) {
    await expect(line(index, 1)).toHaveText("alpha 1 right");
    await expect(line(index, 2)).toHaveText("alpha 2 left");
    await expect(pane(page, index).locator(".tab")).toHaveClass(/dirty/);
  }

  // Undone from the second view, newest first, whoever typed it.
  await line(1, 5).click();
  await page.keyboard.press("Meta+z");
  await expect(line(0, 2)).toHaveText("alpha 2");
  await expect(line(1, 2)).toHaveText("alpha 2");
  await menu(page, "undo");
  await expect(line(0, 1)).toHaveText("alpha 1");
  await page.keyboard.press("Meta+Shift+z");
  await expect(line(0, 1)).toHaveText("alpha 1 right");

  // Closing the view that had the history hands it over, without asking.
  await pane(page, 0).locator(".tab-close").click();
  await expect(pane(page, 1)).toBeHidden();
  await expect(line(0, 1)).toHaveText("alpha 1 right");
  await menu(page, "undo");
  await menu(page, "undo");
  await expect(line(0, 0)).toHaveText("alpha 0");
  await menu(page, "redo");
  await expect(line(0, 0)).toHaveText("alpha 0 first");
  expect(errors).toEqual([]);
});

test("two views become one when both land in a pane", async ({ page }) => {
  const errors = await open(page, [A, B]);
  await menu(page, "open_in_both_panes");
  await expect(titles(page, 1)).toHaveText(["a.txt"]);
  await menu(page, "move_to_other_pane");
  await expect(titles(page, 0)).toHaveText(["b.txt", "a.txt"]);
  await expect(pane(page, 1)).toBeHidden();
  expect(errors).toEqual([]);
});
