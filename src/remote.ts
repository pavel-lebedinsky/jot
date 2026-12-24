// Fetch, pull and push: one at a time, with progress shown and a way to cancel.

import { hasConflicts, isRejectedPush, shortProgress } from "./core/githistory";
import { errorMessage } from "./core/text";
import type { GitStatus } from "./core/types";
import type { Backend, Dialogs } from "./ports";
import type { PickerPort } from "./workspace";

export interface RemoteDeps {
  backend: Pick<
    Backend,
    "gitFetch" | "gitPull" | "gitPush" | "gitOutgoing" | "gitCancel" | "gitAskpassReply"
  >;
  picker: Pick<PickerPort, "ask">;
  dialogs: Pick<Dialogs, "confirm" | "showError" | "showInfo">;
  status(): GitStatus | null;
  refresh(): Promise<void>;
  checkDisk(): Promise<void>;
  view: { setProgress(text: string | null): void };
}

const CANCELLED = "cancelled";
const SHOWN_COMMITS = 8;

export class Remote {
  private running: string | null = null;
  /** The repository the running operation works in: what Cancel stops. */
  private runningIn: string | null = null;

  constructor(private readonly deps: RemoteDeps) {}

  get busy(): boolean {
    return this.running !== null;
  }

  async fetch(): Promise<void> {
    await this.operate("Fetching…", (root) => this.deps.backend.gitFetch(root));
  }

  async pull(): Promise<void> {
    await this.operate("Pulling…", (root) => this.deps.backend.gitPull(root));
  }

  async push(): Promise<void> {
    const status = this.deps.status();
    if (status === null) {
      this.notARepository();
      return;
    }
    const root = status.root;
    let outgoing: string[];
    try {
      outgoing = await this.deps.backend.gitOutgoing(root);
    } catch (error) {
      void this.deps.dialogs.showError(errorMessage(error));
      return;
    }
    const target = status.branch.upstream ?? `origin/${status.branch.name ?? "HEAD"} (new)`;
    if (outgoing.length === 0 && status.branch.upstream !== null) {
      void this.deps.dialogs.showInfo("Nothing to push: the branch is up to date.");
      return;
    }
    const shown = outgoing.slice(0, SHOWN_COMMITS).map((subject) => `  • ${subject}`);
    if (outgoing.length > SHOWN_COMMITS)
      shown.push(`  … and ${outgoing.length - SHOWN_COMMITS} more`);
    const count = `${outgoing.length} commit${outgoing.length === 1 ? "" : "s"}`;
    const question = `Push ${count} to ${target}?\n\n${shown.join("\n")}`;
    if (!(await this.deps.dialogs.confirm(question, "Push"))) return;

    const pushed = await this.operate("Pushing…", (dir) => this.deps.backend.gitPush(dir), true);
    if (pushed.kind !== "failed") return;
    if (!isRejectedPush(pushed.message)) {
      this.report(pushed.message);
      return;
    }
    const retry = await this.deps.dialogs.confirm(
      "The remote has commits you do not have yet, so the push was rejected. Pull first, then push again?",
      "Pull and Push",
    );
    if (!retry) return;
    const pulled = await this.operate("Pulling…", (dir) => this.deps.backend.gitPull(dir));
    if (pulled.kind === "ok")
      await this.operate("Pushing…", (dir) => this.deps.backend.gitPush(dir));
  }

  /** Shows a progress line Git reported for the running operation. */
  showProgress(line: string): void {
    if (this.running !== null) {
      this.deps.view.setProgress(`${this.running} ${shortProgress(line)}`);
    }
  }

  /** Asks the user what Git asks for (a user name or password). */
  async askpass(question: { id: number; prompt: string }): Promise<void> {
    const answer = await this.deps.picker.ask({
      placeholder: question.prompt.replace(/:\s*$/, ""),
      secret: !question.prompt.startsWith("Username"),
    });
    await this.deps.backend.gitAskpassReply(question.id, answer);
  }

  /** Stops the running fetch, pull or push. */
  async cancel(): Promise<void> {
    if (this.runningIn !== null) await this.deps.backend.gitCancel(this.runningIn);
  }

  /**
   * Runs one operation with progress shown. A failure is reported unless
   * `quiet`, which lets the caller handle it. Not running at all (busy, no
   * repository) and cancelling are `skipped`, and already explained.
   */
  private async operate(
    progress: string,
    action: (root: string) => Promise<unknown>,
    quiet = false,
  ): Promise<Outcome> {
    const status = this.deps.status();
    if (status === null) {
      this.notARepository();
      return { kind: "skipped" };
    }
    if (this.running !== null) {
      void this.deps.dialogs.showInfo(`${this.running} is already running.`);
      return { kind: "skipped" };
    }
    this.running = progress;
    this.runningIn = status.root;
    this.deps.view.setProgress(progress);
    let failure: string | null = null;
    try {
      await action(status.root);
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      this.running = null;
      this.runningIn = null;
      this.deps.view.setProgress(null);
    }
    await this.deps.refresh();
    await this.deps.checkDisk();
    if (failure === null) return { kind: "ok" };
    if (failure === CANCELLED) return { kind: "skipped" };
    if (!quiet || hasConflicts(failure)) this.report(failure);
    return hasConflicts(failure) ? { kind: "skipped" } : { kind: "failed", message: failure };
  }

  private report(message: string): void {
    if (hasConflicts(message)) {
      void this.deps.dialogs.showInfo(
        "There are conflicts. Resolve them in the Commit panel (⌘K), then commit to finish; or use Git: Abort Merge or Rebase.",
      );
    } else {
      void this.deps.dialogs.showError(message);
    }
  }

  private notARepository(): void {
    void this.deps.dialogs.showInfo("This folder is not a Git repository.");
  }
}

type Outcome = { kind: "ok" } | { kind: "failed"; message: string } | { kind: "skipped" };
