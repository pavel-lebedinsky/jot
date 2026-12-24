// Events from the backend and the window. Every listener is scoped to this
// window: with several windows open, a menu action or a close request is
// meant for one of them only.

import { emit, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import { isCommandId, type CommandId } from "../commands";

const current = getCurrentWebviewWindow();

/** A menu item was chosen while this window was in front. */
export function onMenuAction(handler: (id: CommandId) => void): Promise<UnlistenFn> {
  return current.listen<unknown>("menu-action", ({ payload }) => {
    if (isCommandId(payload)) handler(payload);
    else console.warn("ignoring unknown menu action", payload);
  });
}

/**
 * The backend wants this window's session saved because the window is
 * closing or the app is quitting; the handler must save, then confirm.
 */
export async function onFlushRequested(handler: () => void): Promise<UnlistenFn> {
  const unlisten = await Promise.all([
    current.listen("close-requested", handler),
    current.listen("quit-requested", handler),
  ]);
  return () => unlisten.forEach((stop) => stop());
}

/** Files or folders were handed to the app (Finder, the Dock, `open -a`). */
export function onOpenPaths(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  return current.listen<string[]>("open-paths", ({ payload }) => handler(payload));
}

/** Files or folders were dropped onto this window. */
export function onDropPaths(handler: (paths: string[]) => void): Promise<UnlistenFn> {
  return current.onDragDropEvent(({ payload }) => {
    if (payload.type === "drop") handler(payload.paths);
  });
}

/** This window gained focus, e.g. after switching back from another app. */
export function onWindowFocused(handler: () => void): Promise<UnlistenFn> {
  return current.onFocusChanged(({ payload: focused }) => {
    if (focused) handler();
  });
}

const SETTINGS_CHANGED = "settings-changed";

/** Tells the other windows that settings.json changed. */
export function announceSettingsChanged(): Promise<void> {
  return emit(SETTINGS_CHANGED, current.label);
}

/** Another window changed settings.json. */
export function onSettingsChanged(handler: () => void): Promise<UnlistenFn> {
  return current.listen<string>(SETTINGS_CHANGED, ({ payload: sender }) => {
    if (sender !== current.label) handler();
  });
}

/** A line of progress from the running fetch, pull or push. */
export function onGitProgress(handler: (line: string) => void): Promise<UnlistenFn> {
  return current.listen<string>("git-progress", ({ payload }) => handler(payload));
}

/** Git needs a user name or password; answer with `gitAskpassReply`. */
export function onGitAskpass(
  handler: (question: { id: number; prompt: string }) => void,
): Promise<UnlistenFn> {
  return current.listen<{ id: number; prompt: string }>("git-askpass", ({ payload }) =>
    handler(payload),
  );
}
