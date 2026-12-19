// Branches and stashes: the branch popup and what its actions do.

import { branchNameProblem, hasConflicts, orderBranches } from "./core/githistory";
import { isDirty } from "./core/gitstatus";
import { errorMessage } from "./core/text";
import type { BranchInfo, GitStatus } from "./core/types";
import type { Backend, Dialogs } from "./ports";
import type { PickerPort } from "./workspace";

export interface BranchesDeps {
  backend: Pick<
    Backend,
    | "gitBranches"
    | "gitCheckout"
    | "gitCreateBranch"
    | "gitRenameBranch"
    | "gitDeleteBranch"
    | "gitMerge"
    | "gitRebase"
    | "gitOperation"
    | "gitAbort"
    | "gitStashPush"
    | "gitStashList"
    | "gitStashApply"
  >;
  dialogs: Pick<Dialogs, "confirm" | "showError" | "showInfo">;
  picker: PickerPort;
  /** The latest Git status, or `null` outside a repository. */
  status(): GitStatus | null;
  /** Reads the Git status again. */
  refresh(): Promise<void>;
  /** Reloads open files whose contents Git may have changed. */
  checkDisk(): Promise<void>;
  /** Shows how a branch differs from the current one. */
  compareWithCurrent(branch: string): Promise<void>;
}

type Action = "checkout" | "newFrom" | "rename" | "delete" | "merge" | "rebase" | "compare";

export class Branches {
  constructor(private readonly deps: BranchesDeps) {}

  /** The popup: pick a branch, then what to do with it. */
  async showPopup(): Promise<void> {
    const root = this.root();
    if (root === null) return;
    let branches: BranchInfo[];
    try {
      branches = orderBranches(await this.deps.backend.gitBranches(root));
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return;
    }
    type Choice = { kind: "new" } | { kind: "branch"; branch: BranchInfo };
    const choice = await this.deps.picker.pick<Choice>({
      placeholder: "Branches",
      items: [
        { label: "New Branch…", detail: "from the current commit", value: { kind: "new" } },
        ...branches.map((branch) => ({
          label: branch.name,
          detail: describe(branch),
          value: { kind: "branch" as const, branch },
        })),
      ],
    });
    if (choice === null) return;
    if (choice.kind === "new") await this.newBranch(null);
    else await this.act(choice.branch);
  }

  private async act(branch: BranchInfo): Promise<void> {
    const items: { label: string; value: Action }[] = [];
    if (!branch.current) items.push({ label: "Checkout", value: "checkout" });
    items.push({ label: "New Branch from Here…", value: "newFrom" });
    if (!branch.remote) items.push({ label: "Rename…", value: "rename" });
    if (!branch.remote && !branch.current) items.push({ label: "Delete", value: "delete" });
    if (!branch.current) {
      items.push(
        { label: "Merge into Current", value: "merge" },
        { label: "Rebase Current onto This", value: "rebase" },
        { label: "Compare with Current", value: "compare" },
      );
    }
    const action = await this.deps.picker.pick<Action>({
      placeholder: branch.name,
      items,
    });
    switch (action) {
      case "checkout":
        return this.checkout(branch);
      case "newFrom":
        return this.newBranch(branch.name);
      case "rename":
        return this.rename(branch);
      case "delete":
        return this.delete(branch);
      case "merge":
        return this.merge(branch);
      case "rebase":
        return this.rebase(branch);
      case "compare":
        return this.deps.compareWithCurrent(branch.name);
      case null:
        return;
    }
  }

  /** Switches branch, asking what to do with uncommitted changes first. */
  async checkout(branch: BranchInfo): Promise<void> {
    const root = this.root();
    if (root === null) return;
    let stashed = false;
    const status = this.deps.status();
    if (status && isDirty(status)) {
      const how = await this.deps.picker.pick<"carry" | "stash">({
        placeholder: `You have uncommitted changes. Switch to ${branch.name}…`,
        items: [
          {
            label: "Carry changes over",
            detail: "Git's default; fails if they conflict",
            value: "carry",
          },
          { label: "Stash changes first", detail: "put them back with Unstash", value: "stash" },
        ],
      });
      if (how === null) return;
      if (how === "stash") {
        if (
          !(await this.run(() =>
            this.deps.backend.gitStashPush(root, `Before switching to ${branch.name}`, true),
          ))
        ) {
          return;
        }
        stashed = true;
      }
    }
    const done = await this.run(() =>
      this.deps.backend.gitCheckout(root, branch.name, branch.remote),
    );
    if (!done && stashed) {
      void this.deps.dialogs.showInfo(
        "Your changes are in the stash. Use Git: Unstash Changes… to get them back.",
      );
    }
    await this.settle();
  }

  async newBranch(start: string | null): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const name = await this.deps.picker.ask({
      placeholder: start === null ? "New branch name" : `New branch name, from ${start}`,
    });
    if (name === null) return;
    const problem = branchNameProblem(name);
    if (problem !== null) {
      void this.deps.dialogs.showError(problem);
      return;
    }
    await this.run(() => this.deps.backend.gitCreateBranch(root, name, start));
    await this.settle();
  }

  private async rename(branch: BranchInfo): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const name = await this.deps.picker.ask({
      placeholder: `Rename ${branch.name} to`,
      initial: branch.name,
    });
    if (name === null || name === branch.name) return;
    const problem = branchNameProblem(name);
    if (problem !== null) {
      void this.deps.dialogs.showError(problem);
      return;
    }
    await this.run(() => this.deps.backend.gitRenameBranch(root, branch.name, name));
    await this.settle();
  }

  private async delete(branch: BranchInfo): Promise<void> {
    const root = this.root();
    if (root === null) return;
    if (!(await this.deps.dialogs.confirm(`Delete the branch "${branch.name}"?`, "Delete"))) return;
    try {
      await this.deps.backend.gitDeleteBranch(root, branch.name, false);
    } catch (error) {
      const message = errorMessage(error);
      if (/not fully merged/i.test(message)) {
        const force = await this.deps.dialogs.confirm(
          `"${branch.name}" has commits that are not merged anywhere. Delete it anyway?`,
          "Delete Anyway",
        );
        if (force) await this.run(() => this.deps.backend.gitDeleteBranch(root, branch.name, true));
      } else {
        void this.deps.dialogs.showError(message);
      }
    }
    await this.settle();
  }

  private async merge(branch: BranchInfo): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const current = this.deps.status()?.branch.name ?? "the current branch";
    if (!(await this.deps.dialogs.confirm(`Merge "${branch.name}" into ${current}?`, "Merge")))
      return;
    await this.run(() => this.deps.backend.gitMerge(root, branch.name));
    await this.settle();
  }

  private async rebase(branch: BranchInfo): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const current = this.deps.status()?.branch.name ?? "the current branch";
    const question = `Rebase ${current} onto "${branch.name}"? This rewrites the commits of ${current}.`;
    if (!(await this.deps.dialogs.confirm(question, "Rebase"))) return;
    await this.run(() => this.deps.backend.gitRebase(root, branch.name));
    await this.settle();
  }

  /** Gives up the merge or rebase in progress. */
  async abort(): Promise<void> {
    const root = this.root();
    if (root === null) return;
    const operation = await this.deps.backend.gitOperation(root).catch(() => null);
    if (operation === null) {
      void this.deps.dialogs.showInfo("There is no merge or rebase in progress.");
      return;
    }
    if (
      !(await this.deps.dialogs.confirm(
        `Abort the ${operation}? Its changes are thrown away.`,
        "Abort",
      ))
    ) {
      return;
    }
    await this.run(() => this.deps.backend.gitAbort(root));
    await this.settle();
  }

  /** Puts the uncommitted changes (and new files) away. */
  async stash(): Promise<void> {
    const root = this.root();
    const status = this.deps.status();
    if (root === null || status === null) return;
    if (!isDirty(status)) {
      void this.deps.dialogs.showInfo("There are no changes to stash.");
      return;
    }
    const message = await this.deps.picker.ask({
      placeholder: "Stash message",
      initial: `WIP on ${status.branch.name ?? "HEAD"}`,
    });
    if (message === null) return;
    await this.run(() => this.deps.backend.gitStashPush(root, message, true));
    await this.settle();
  }

  /** Brings a stash back, keeping it or not. */
  async unstash(): Promise<void> {
    const root = this.root();
    if (root === null) return;
    let stashes;
    try {
      stashes = await this.deps.backend.gitStashList(root);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return;
    }
    if (stashes.length === 0) {
      void this.deps.dialogs.showInfo("There are no stashes.");
      return;
    }
    const index = await this.deps.picker.pick<number>({
      placeholder: "Unstash",
      items: stashes.map((entry) => ({
        label: entry.message,
        detail: `stash@{${entry.index}}`,
        value: entry.index,
      })),
    });
    if (index === null) return;
    const how = await this.deps.picker.pick<"pop" | "apply">({
      placeholder: "Unstash",
      items: [
        { label: "Pop", detail: "apply, then remove the stash", value: "pop" },
        { label: "Apply", detail: "apply, and keep the stash", value: "apply" },
      ],
    });
    if (how === null) return;
    await this.run(() => this.deps.backend.gitStashApply(root, index, how === "pop"));
    await this.settle();
  }

  /** Runs a Git action, reporting a failure; returns whether it worked. */
  private async run(action: () => Promise<unknown>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      const message = errorMessage(error);
      if (hasConflicts(message)) {
        void this.deps.dialogs.showInfo(
          "There are conflicts. Resolve them in the Commit panel (⌘K), then commit to finish; or use Git: Abort Merge or Rebase.",
        );
      } else {
        void this.deps.dialogs.showError(message);
      }
      return false;
    }
  }

  /** After any action: the status and the open files may have changed. */
  private async settle(): Promise<void> {
    await this.deps.refresh();
    await this.deps.checkDisk();
  }

  private root(): string | null {
    const status = this.deps.status();
    if (status === null) {
      void this.deps.dialogs.showInfo("This folder is not a Git repository.");
      return null;
    }
    return status.root;
  }
}

function describe(branch: BranchInfo): string {
  if (branch.current) return "current";
  if (branch.remote) return "remote";
  return branch.upstream ?? "";
}
