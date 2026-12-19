import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitStates, GitSummary } from "./core/gitstatus";
import type { GitDetection, GitStatus } from "./core/types";
import { Git, type GitView } from "./git";

const status = (files: [string, string][] = []): GitDetection => ({
  kind: "repository",
  root: "/p",
  branch: { name: "main", oid: "abc1234", upstream: null, ahead: 1, behind: 0 },
  files: files.map(([path, xy]) => ({ path, xy, renamedFrom: null })),
  truncated: false,
  merging: false,
});

describe("Git", () => {
  let folder: string | null;
  let gitStatus: ReturnType<typeof vi.fn<(folder: string) => Promise<GitDetection>>>;
  let states: (GitStates | null)[];
  let summaries: (GitSummary | null)[];
  let statuses: (GitStatus | null)[];
  let git: Git;

  beforeEach(() => {
    folder = "/p";
    gitStatus = vi.fn(() => Promise.resolve(status()));
    states = [];
    summaries = [];
    statuses = [];
    const view: GitView = {
      setStates: (value) => states.push(value),
      setSummary: (value) => summaries.push(value),
    };
    git = new Git({
      backend: { gitStatus },
      folder: () => folder,
      view,
      onStatus: (value) => statuses.push(value),
    });
  });

  it("shows the states and the branch", async () => {
    gitStatus.mockResolvedValue(status([["a.txt", ".M"]]));
    await git.refresh();
    expect(gitStatus).toHaveBeenCalledWith("/p");
    expect(states[0]?.get("/p/a.txt")).toBe("modified");
    expect(summaries[0]).toMatchObject({ name: "⎇ main*", counts: "↑1" });
    expect(statuses[0]?.files).toHaveLength(1);
  });

  it("shows nothing when the folder is not a repository", async () => {
    gitStatus.mockResolvedValue({ kind: "notRepository" });
    await git.refresh();
    expect(states).toEqual([null]);
    expect(summaries).toEqual([null]);
    expect(statuses).toEqual([null]);
  });

  it("shows nothing when Git cannot be used, but logs why", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    gitStatus.mockResolvedValue({ kind: "unavailable", reason: "git is not installed" });
    await git.refresh();
    expect(summaries).toEqual([null]);
    expect(info).toHaveBeenCalledWith("Git is not used: git is not installed");
    info.mockRestore();
  });

  it("says nothing without a folder, and does not ask", async () => {
    folder = null;
    await git.refresh();
    expect(gitStatus).not.toHaveBeenCalled();
    expect(states).toEqual([null]);
    expect(summaries).toEqual([null]);
  });

  it("never runs two refreshes at once, and runs one more if asked meanwhile", async () => {
    let finish: (value: GitDetection) => void = () => {};
    gitStatus.mockImplementationOnce(
      () => new Promise<GitDetection>((resolve) => (finish = resolve)),
    );
    const first = git.refresh();
    const second = git.refresh();
    const third = git.refresh();
    expect(gitStatus).toHaveBeenCalledTimes(1);

    finish(status());
    await Promise.all([first, second, third]);

    // Three requests while one was running collapse into one more run.
    expect(gitStatus).toHaveBeenCalledTimes(2);
  });

  it("keeps what is shown when a refresh fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await git.refresh();
    gitStatus.mockRejectedValue(new Error("boom"));
    await git.refresh();
    expect(states).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
    // And later refreshes still work.
    gitStatus.mockResolvedValue(status());
    await git.refresh();
    expect(states).toHaveLength(2);
    warn.mockRestore();
  });

  it("says when the list was cut short", async () => {
    gitStatus.mockResolvedValue({ ...status(), truncated: true } as GitDetection);
    await git.refresh();
    expect(summaries[0]?.counts).toContain("(partial)");
  });
});
