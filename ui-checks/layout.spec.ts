// What happy-dom cannot see: where things are once a page is laid out.

import { expect, type Locator, type Page, test } from "@playwright/test";

import type { Scenario, ScenarioTab } from "./scenario";

const lines = (line: string) => Array.from({ length: 200 }, (_, i) => `${line} ${i}`).join("\n");

const TABS = {
  text: { path: "/a.txt", content: lines("some text on line") },
  hex: { path: "/a.bin", content: "\0\x01ABCD".repeat(500), encoding: "binary" },
  live: { path: "/a.md", content: lines("- item"), markdownMode: "live" },
  preview: { path: "/b.md", content: lines("Paragraph\n"), markdownMode: "preview" },
} satisfies Record<string, ScenarioTab>;
const SIZES = [
  { width: 900, height: 500 },
  { width: 600, height: 400 },
];
/** Bars stacked over and under the document. */
const BARS = [
  "[data-pane='0'] .tabs",
  "[data-pane='0'] .markdownbar",
  "[data-pane='0'] .hex-toolbar",
  "#status",
];

async function open(page: Page, scenario: Scenario): Promise<Error[]> {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.addInitScript((given) => (window.scenario = given), scenario);
  await page.goto("/");
  await expect(page.locator("#status .status-views")).toBeVisible();
  return errors;
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`not on screen: ${String(locator)}`);
  return { ...found, right: found.x + found.width, bottom: found.y + found.height };
}

async function expectInWindow(page: Page, selector: string): Promise<void> {
  const window = page.viewportSize() ?? { width: 0, height: 0 };
  const found = await box(page.locator(selector));
  expect(found.y, `${selector} top`).toBeGreaterThanOrEqual(0);
  expect(found.bottom, `${selector} bottom`).toBeLessThanOrEqual(window.height);
}

async function expectStacked(page: Page): Promise<void> {
  const shown: { selector: string; y: number; bottom: number }[] = [];
  for (const selector of BARS) {
    const bar = page.locator(selector);
    if (await bar.isVisible()) shown.push({ selector, ...(await box(bar)) });
  }
  shown.sort((a, b) => a.y - b.y);
  shown.reduce((above, bar) => {
    expect(bar.y, `${bar.selector} under ${above.selector}`).toBeGreaterThanOrEqual(
      above.bottom - 0.5,
    );
    return bar;
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const size of SIZES) {
    for (const [mode, tab] of Object.entries(TABS)) {
      test(`${mode}, ${theme}, ${size.width}×${size.height}: everything is in the window`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        const errors = await open(page, { theme, tabs: [tab] });
        await expectInWindow(page, "[data-pane='0'] .tabs");
        await expectInWindow(page, "#status");
        await expectStacked(page);
        expect(errors).toEqual([]);
      });
    }
  }
}

test("the hex view takes exactly the text editor's place", async ({ page }) => {
  await open(page, { theme: "light", tabs: [TABS.hex] });
  const host = await box(page.locator("[data-pane='0'] .editor"));
  const hex = await box(page.locator("[data-pane='0'] .hex-view"));
  expect([hex.y, hex.bottom]).toEqual([host.y, host.bottom]);
  await expect(page.locator("[data-pane='0'] .editor > .cm-editor")).toBeHidden();
});

test("Text and Hex in the status bar switch and keep it on screen", async ({ page }) => {
  await open(page, { theme: "light", tabs: [TABS.text] });
  for (const [button, shown] of [
    ["Hex", "[data-pane='0'] .hex-view"],
    ["Text", "[data-pane='0'] .editor > .cm-editor"],
  ] as const) {
    await page.locator(".status-views").getByRole("button", { name: button }).click();
    await expect(page.locator(shown)).toBeVisible();
    await expectInWindow(page, "#status");
  }
});

test("the find panel and the minimap keep clear of each other", async ({ page }) => {
  await open(page, { theme: "light", tabs: [TABS.text] });
  await page.evaluate(() => window.menu("find"));
  const panel = await box(page.locator(".find-panel"));
  const map = await box(page.locator(".cm-minimap"));
  const host = await box(page.locator("[data-pane='0'] .editor"));
  expect(panel.y).toBeGreaterThanOrEqual(host.y);
  expect(panel.bottom).toBeLessThanOrEqual(host.bottom);
  expect(panel.y >= map.bottom - 0.5 || panel.bottom <= map.y + 0.5).toBe(true);
});

test("replace in files fits in the sidebar", async ({ page }) => {
  await open(page, { theme: "dark", tabs: [TABS.text], folder: true });
  await page.evaluate(() => window.menu("replace_in_files"));
  const fields = page.locator(".search-panel input");
  await fields.first().fill("old");
  await fields.last().fill("new");
  await expect(page.locator(".search-after")).toBeVisible();
  const sidebar = await box(page.locator("#sidebar"));
  for (const selector of [".search-replace button", ".search-match .search-dismiss"]) {
    const found = await box(page.locator(selector));
    expect(found.right, selector).toBeLessThanOrEqual(sidebar.right);
  }
  // The new text goes under the old.
  const before = await box(page.locator(".search-match .search-preview"));
  const after = await box(page.locator(".search-after"));
  expect(after.y).toBeGreaterThanOrEqual(before.bottom - 0.5);
});

test("Go to Symbol lists a file's headings and jumps", async ({ page }) => {
  const content = Array.from({ length: 40 }, (_, i) => `# Part ${i}\n\ntext\n`).join("\n");
  await open(page, { theme: "light", tabs: [{ path: "/a.md", content }] });
  await page.evaluate(() => window.menu("go_to_symbol"));
  await expect(page.locator(".picker-item")).toHaveCount(40);
  await page.keyboard.type("Part 33");
  await page.keyboard.press("Enter");
  await expect(page.locator("#status")).toContainText("Ln 133");
});

test("the outline follows the file and the cursor, and jumps", async ({ page }) => {
  const content = "# One\n\ntext\n\n## Two\n\nmore\n";
  const errors = await open(page, {
    theme: "light",
    folder: true,
    tabs: [{ path: "/p/a.md", content }],
  });
  await page.evaluate(() => window.menu("show_outline"));
  const rows = page.locator(".outline-row");
  await expect(rows.locator(".outline-name")).toHaveText(["One", "Two"]);
  await rows.nth(1).click();
  await expect(rows.nth(1)).toHaveClass(/current/);
  await page.keyboard.press("End");
  await page.keyboard.type(" more words");
  await expect(rows.locator(".outline-name")).toHaveText(["One", "Two more words"]);
  expect(errors).toEqual([]);
});

test("New File and New Folder are in the Files view's header", async ({ page }) => {
  const errors = await open(page, { theme: "light", folder: true, tabs: [TABS.text] });
  await page.locator("[aria-label='Files']").click();
  for (const name of ["New File", "New Folder"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(
      page.getByPlaceholder(`${name.replace("New F", "New f")} name (in p)`),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.locator("[aria-label='Search']").click();
  await expect(page.locator(".sidebar-create").first()).toBeHidden();
  expect(errors).toEqual([]);
});

test("the branch is at the left end of the status bar", async ({ page }) => {
  const errors = await open(page, { theme: "light", tabs: [TABS.text] });
  // No repository behind the stand-in backend: show the control by hand.
  await page.locator(".status-branch").evaluate((branch: HTMLElement) => {
    branch.hidden = false;
    branch.textContent = "a-very-long-branch-name-that-goes-on-and-on-and-on";
  });
  await page.setViewportSize({ width: 600, height: 400 });
  const branch = await box(page.locator(".status-branch"));
  const views = await box(page.locator(".status-views"));
  expect(branch.x).toBeLessThan(20);
  expect(branch.right).toBeLessThan(views.x);
  await expectInWindow(page, "#status");
  expect((await box(page.locator(".status-details"))).right).toBeLessThanOrEqual(600);
  expect(errors).toEqual([]);
});
