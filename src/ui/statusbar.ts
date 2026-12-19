import type { GitSummary } from "../core/gitstatus";
import type { StatusBarPort, StatusInfo } from "../ports";

export interface StatusBarHandlers {
  /** The branch was clicked. */
  onBranchClick(): void;
  /** The progress of a fetch, pull or push was clicked: cancel it. */
  onProgressClick(): void;
}

export class StatusBar implements StatusBarPort {
  private readonly progress = document.createElement("span");
  private readonly position = document.createElement("span");
  private readonly branch = document.createElement("span");
  private readonly branchName = document.createElement("span");
  private readonly branchCounts = document.createElement("span");
  private readonly details = document.createElement("span");

  constructor(root: HTMLElement, handlers: StatusBarHandlers) {
    this.progress.className = "status-progress";
    this.progress.hidden = true;
    this.progress.title = "Click to cancel";
    this.progress.addEventListener("click", () => handlers.onProgressClick());
    this.branch.addEventListener("click", () => handlers.onBranchClick());
    this.details.className = "status-details";
    this.branch.className = "status-branch";
    this.branchName.className = "status-branch-name";
    this.branchCounts.className = "status-branch-counts";
    this.branch.append(this.branchName, this.branchCounts);
    this.branch.hidden = true;
    const right = document.createElement("span");
    right.className = "status-right";
    right.append(this.progress, this.branch, this.details);
    root.append(this.position, right);
  }

  /** Shows the Git branch; `null` hides it. */
  setGitSummary(summary: GitSummary | null): void {
    this.branch.hidden = summary === null;
    this.branchName.textContent = summary?.name ?? "";
    this.branchCounts.textContent = summary?.counts ?? "";
    this.branch.title = summary?.tooltip ?? "";
  }

  /** Shows what a fetch, pull or push is doing; `null` hides it. */
  setProgress(text: string | null): void {
    this.progress.hidden = text === null;
    this.progress.textContent = text ?? "";
  }

  render(status: StatusInfo | null): void {
    if (status === null) {
      this.position.textContent = "";
      this.details.textContent = "";
      return;
    }
    let position = `Ln ${status.line}, Col ${status.column}`;
    if (status.selections > 1) position += ` (${status.selections} selections)`;
    else if (status.selectedChars > 0) position += ` (${status.selectedChars} selected)`;
    this.position.textContent = position;
    this.details.textContent = [
      status.indent,
      "UTF-8",
      status.lineEnding,
      status.language ?? "Plain Text",
    ].join("    ");
  }
}
