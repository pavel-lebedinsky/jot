# Plan: UI checks in WebKit

Unit tests run in happy-dom, which does not lay out a page. In 0.3.5 the hidden text editor still
took up space and pushed the status bar off the window, and every test passed. These checks load
the real interface in a browser engine and measure it.

## What it does

- The app's own page and `main.ts`, with only the Tauri backend faked (`ui-checks/start.ts`).
- Playwright's **WebKit** opens it, drives it and asserts on positions and sizes.
- Checks to start with:
  - the status bar is inside the window, in text, hex and Markdown modes;
  - the hex view starts where the editor starts and fills it;
  - no two toolbars overlap, at 900×500 and 600×400;
  - the find panel, minimap and scrollbar do not cover each other;
  - light and dark themes.
- Screenshots are saved on failure, in `ui-checks/results/`. No pixel comparison: it breaks on every font difference.

## Limits

Playwright's WebKit is close to, but not the same as, the WebKit view in the macOS app. The native
menu, dialogs and the Rust side are not covered.

## Design

- The fake is at the IPC boundary (`@tauri-apps/api/mocks`), so the wiring in `main.ts` is
  checked too.
- A new development dependency, `@playwright/test`, and its WebKit download.
- `scripts/check.sh` gets a `ui` check, skipped with a message if the browser is not installed.
  CI installs it and runs it on macOS first; add Linux and Windows once it is stable.

## State

Built, with the checks above except overlap of the scrollbar, and CI on macOS. Still to do: Linux
and Windows on CI once macOS has proved stable.
