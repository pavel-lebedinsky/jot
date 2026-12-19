import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitStates } from "./core/gitstatus";
import type { GitStatus } from "./core/types";
import { Git, type GitView } from "./git";

const status = (files: [string, string][] = []): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid: "abc1234", upstream: null, ahead: 1, behind: 0 },
  files: files.map(([path, xy]) => ({ path, xy, renamedFrom: null })),
  truncated: false,
});

describe("Git", () => {
  let folder: string | null;
  let gitStatus: ReturnType<typeof vi.fn<(folder: string) => Promise<GitStatus | null>>>;
  let states: (GitStates | null)[];
  let branches: (string | null)[];
  let git: Git;

  beforeEach(() => {
    folder = "/p";
    gitStatus = vi.fn(() => Promise.resolve<GitStatus | null>(status()));
    states = [];
    branches = [];
    const view: GitView = {
      setStates: (value) => states.push(value),
      setBranch: (label) => branches.push(label),
    };
    git = new Git({ backend: { gitStatus }, folder: () => folder, view });
  });

  it("shows the states and the branch", async () => {
    gitStatus.mockResolvedValue(status([["a.txt", ".M"]]));
    await git.refresh();
    expect(gitStatus).toHaveBeenCalledWith("/p");
    expect(states[0]?.get("/p/a.txt")).toBe("modified");
    expect(branches).toEqual(["⎇ main* ↑1"]);
  });

  it("shows nothing for a folder that is not a repository", async () => {
    gitStatus.mockResolvedValue(null);
    await git.refresh();
    expect(states).toEqual([null]);
    expect(branches).toEqual([null]);
  });

  it("shows nothing without a folder, and does not ask", async () => {
    folder = null;
    await git.refresh();
    expect(gitStatus).not.toHaveBeenCalled();
    expect(states).toEqual([null]);
  });

  it("never runs two refreshes at once, and runs one more if asked meanwhile", async () => {
    let finish: (value: GitStatus) => void = () => {};
    gitStatus.mockImplementationOnce(() => new Promise<GitStatus>((resolve) => (finish = resolve)));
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
    gitStatus.mockResolvedValue({ ...status(), truncated: true });
    await git.refresh();
    expect(branches[0]).toContain("(partial)");
  });
});
