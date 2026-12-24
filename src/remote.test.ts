import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GitStatus } from "./core/types";
import { Remote } from "./remote";
import { FakeBackend, fakeDialogs, type FakeDialogs, FakePicker } from "./testing/fakes";

const status = (upstream: string | null = "origin/main"): GitStatus => ({
  root: "/p",
  branch: { name: "main", oid: "abc", upstream, ahead: 0, behind: 0 },
  files: [],
  truncated: false,
  merging: false,
});

describe("Remote", () => {
  let backend: FakeBackend;
  let dialogs: FakeDialogs;
  let current: GitStatus | null;
  let progress: (string | null)[];
  let refresh: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let checkDisk: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let remote: Remote;
  let picker: FakePicker;

  beforeEach(() => {
    backend = new FakeBackend();
    dialogs = fakeDialogs();
    picker = new FakePicker();
    current = status();
    progress = [];
    refresh = vi.fn(() => Promise.resolve());
    checkDisk = vi.fn(() => Promise.resolve());
    remote = new Remote({
      backend,
      dialogs,
      picker,
      status: () => current,
      refresh,
      checkDisk,
      view: { setProgress: (text) => progress.push(text) },
    });
  });

  it("fetches with progress shown, then reloads the status", async () => {
    await remote.fetch();
    expect(backend.gitFetch).toHaveBeenCalledWith("/p");
    expect(progress).toEqual(["Fetching…", null]);
    expect(refresh).toHaveBeenCalled();
  });

  it("shows Git's progress beside what is running", async () => {
    backend.gitFetch.mockImplementation(() => {
      remote.showProgress("remote: Counting objects:  45% (9/20)");
      remote.showProgress("Total 3 (delta 0), done.");
      return Promise.resolve("");
    });
    await remote.fetch();
    expect(progress).toEqual([
      "Fetching…",
      "Fetching… Counting objects 45%",
      "Fetching… Total 3 (delta 0)",
      null,
    ]);
    // A line that arrives after the end is not shown.
    remote.showProgress("Writing objects: 1%");
    expect(progress).toHaveLength(4);
  });

  it("asks for a password with the typing hidden, and passes it on", async () => {
    picker.typed = ["me", "s3cret"];
    await remote.askpass({ id: 1, prompt: "Username for 'https://host': " });
    await remote.askpass({ id: 2, prompt: "Password for 'https://me@host': " });
    expect(picker.secrets).toEqual(["Password for 'https://me@host'"]);
    expect(backend.gitAskpassReply.mock.calls).toEqual([
      [1, "me"],
      [2, "s3cret"],
    ]);
  });

  it("declines when the password box is dismissed", async () => {
    await remote.askpass({ id: 3, prompt: "Password for 'https://host': " });
    expect(backend.gitAskpassReply).toHaveBeenCalledWith(3, null);
  });

  it("pulls and reloads open files", async () => {
    await remote.pull();
    expect(backend.gitPull).toHaveBeenCalledWith("/p");
    expect(checkDisk).toHaveBeenCalled();
  });

  it("says so outside a repository", async () => {
    current = null;
    await remote.fetch();
    expect(dialogs.showInfo).toHaveBeenCalledWith("This folder is not a Git repository.");
    expect(backend.gitFetch).not.toHaveBeenCalled();
  });

  it("reports a failure and clears the progress", async () => {
    backend.gitFetch.mockRejectedValue(new Error("Could not resolve host"));
    await remote.fetch();
    expect(dialogs.showError).toHaveBeenCalledWith("Could not resolve host");
    expect(progress).toEqual(["Fetching…", null]);
    expect(remote.busy).toBe(false);
  });

  it("stays quiet about a cancelled operation", async () => {
    backend.gitPull.mockRejectedValue(new Error("cancelled"));
    await remote.pull();
    expect(dialogs.showError).not.toHaveBeenCalled();
  });

  it("sends pull conflicts to the commit panel", async () => {
    backend.gitPull.mockRejectedValue(new Error("CONFLICT (content): Merge conflict in a"));
    await remote.pull();
    expect(dialogs.showError).not.toHaveBeenCalled();
    expect(dialogs.showInfo).toHaveBeenCalledWith(expect.stringContaining("Commit panel"));
  });

  it("runs one operation at a time, and cancels the running one", async () => {
    let finish: () => void = () => {};
    backend.gitFetch.mockImplementationOnce(
      () => new Promise<string>((resolve) => (finish = () => resolve(""))),
    );
    const running = remote.fetch();
    expect(remote.busy).toBe(true);

    await remote.pull();
    expect(dialogs.showInfo).toHaveBeenCalledWith("Fetching… is already running.");
    expect(backend.gitPull).not.toHaveBeenCalled();

    await remote.cancel();
    expect(backend.gitCancel).toHaveBeenCalledWith("/p");
    finish();
    await running;
  });

  it("does not cancel when nothing is running", async () => {
    await remote.cancel();
    expect(backend.gitCancel).not.toHaveBeenCalled();
  });

  describe("pushing", () => {
    it("shows the commits that will go out, and pushes after a yes", async () => {
      backend.gitOutgoing.mockResolvedValue(["Second", "First"]);
      await remote.push();
      expect(dialogs.confirm).toHaveBeenCalledWith(
        "Push 2 commits to origin/main?\n\n  • Second\n  • First",
        "Push",
      );
      expect(backend.gitPush).toHaveBeenCalledWith("/p");
    });

    it("does not push after a no", async () => {
      backend.gitOutgoing.mockResolvedValue(["One"]);
      dialogs.confirm.mockResolvedValue(false);
      await remote.push();
      expect(backend.gitPush).not.toHaveBeenCalled();
    });

    it("says when there is nothing to push", async () => {
      await remote.push();
      expect(dialogs.showInfo).toHaveBeenCalledWith("Nothing to push: the branch is up to date.");
      expect(backend.gitPush).not.toHaveBeenCalled();
    });

    it("offers to publish a branch that has no upstream", async () => {
      current = status(null);
      backend.gitOutgoing.mockResolvedValue(["One"]);
      await remote.push();
      expect(dialogs.confirm).toHaveBeenCalledWith(
        expect.stringContaining("to origin/main (new)"),
        "Push",
      );
    });

    it("lists a few commits and counts the rest", async () => {
      backend.gitOutgoing.mockResolvedValue(Array.from({ length: 12 }, (_, i) => `c${i}`));
      await remote.push();
      const question = dialogs.confirm.mock.calls[0]?.[0] as string;
      expect(question).toContain("Push 12 commits");
      expect(question).toContain("… and 4 more");
    });

    it("offers to pull then push after a rejection", async () => {
      backend.gitOutgoing.mockResolvedValue(["One"]);
      backend.gitPush
        .mockRejectedValueOnce(new Error("! [rejected] main -> main (non-fast-forward)"))
        .mockResolvedValueOnce("");
      await remote.push();
      expect(dialogs.confirm).toHaveBeenLastCalledWith(
        expect.stringContaining("Pull first"),
        "Pull and Push",
      );
      expect(backend.gitPull).toHaveBeenCalledTimes(1);
      expect(backend.gitPush).toHaveBeenCalledTimes(2);
      expect(dialogs.showError).not.toHaveBeenCalled();
    });

    it("does not push again if the pull has conflicts", async () => {
      backend.gitOutgoing.mockResolvedValue(["One"]);
      backend.gitPush.mockRejectedValueOnce(new Error("[rejected] fetch first"));
      backend.gitPull.mockRejectedValue(new Error("CONFLICT (content)"));
      await remote.push();
      expect(backend.gitPush).toHaveBeenCalledTimes(1);
    });

    it("leaves a rejected push alone when the pull is declined", async () => {
      backend.gitOutgoing.mockResolvedValue(["One"]);
      backend.gitPush.mockRejectedValue(new Error("[rejected]"));
      dialogs.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      await remote.push();
      expect(backend.gitPull).not.toHaveBeenCalled();
    });

    it("reports other failures", async () => {
      backend.gitOutgoing.mockResolvedValue(["One"]);
      backend.gitPush.mockRejectedValue(new Error("Permission denied (publickey)"));
      await remote.push();
      expect(dialogs.showError).toHaveBeenCalledWith("Permission denied (publickey)");
    });
  });
});
