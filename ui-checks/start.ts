// Starts the real app over a stand-in for the Tauri backend.

import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

import { DEFAULT_WORKSPACE } from "../src/core/types";
import type {} from "./scenario";

const { theme, tabs, folder } = window.scenario;
const settings = JSON.stringify({ theme });

/** Commands whose answer a check does not depend on. */
const answers: Record<string, unknown> = {
  restore_session: {
    tabs: tabs.map((tab, index) => ({
      id: `t${index}`,
      dirty: false,
      diskModified: 1,
      selection: null,
      scrollAnchor: null,
      ...tab,
    })),
    activeTabId: "t0",
    workspace: folder
      ? { ...DEFAULT_WORKSPACE, folder: "/p", sidebarVisible: true, sidebarView: "search" }
      : DEFAULT_WORKSPACE,
  },
  list_dir: [],
  search_files: {
    files: [
      {
        path: "/p/a-rather-long-file-name.txt",
        relativePath: "a-rather-long-file-name.txt",
        matches: [
          {
            line: 12,
            column: 0,
            length: 3,
            preview: "old text that runs on well past the edge of a narrow sidebar",
            ranges: [[0, 3]],
            hash: "h",
            after: "new text that runs on well past the edge of a narrow sidebar",
          },
        ],
      },
    ],
    matchCount: 1,
    truncated: false,
  },
  settings_path: "/settings.json",
  take_launch_paths: [],
  take_external_request: null,
};

mockWindows("main");
mockIPC(
  (command, args) => {
    const { path, paths, encoding } = (args ?? {}) as {
      path?: string;
      paths?: string[];
      encoding?: string;
    };
    if (command === "stat_files") return paths?.map(() => 1);
    if (command === "read_file") {
      if (path === "/settings.json") return { content: settings, modified: 1 };
      const tab = tabs.find((candidate) => candidate.path === path);
      // Read as asked for, whatever the tab started as.
      return { content: tab?.content ?? "", modified: 1, encoding: encoding ?? tab?.encoding };
    }
    return answers[command] ?? null;
  },
  { shouldMockEvents: true },
);
window.menu = (id) => emit("menu-action", id);

await import("../src/main");
