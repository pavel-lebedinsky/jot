import type { GitSummary } from "../core/gitstatus";
import type { StatusBarPort, StatusInfo } from "../ports";

export interface StatusBarHandlers {
  /** The branch was clicked. */
  onBranchClick(): void;
  /** The progress of a fetch, pull or push was clicked: cancel it. */
  onProgressClick(): void;
  /** The encoding was clicked. */
  onEncodingClick(): void;
  /** Text or Hex was chosen. */
  onViewClick(view: "text" | "hex"): void;
}

export class StatusBar implements StatusBarPort {
  private readonly progress = document.createElement("span");
  private readonly position = document.createElement("span");
  private readonly branch = document.createElement("span");
  private readonly branchName = document.createElement("span");
  private readonly branchCounts = document.createElement("span");
  private readonly details = document.createElement("span");
  private readonly before = document.createElement("span");
  private readonly encoding = document.createElement("span");
  private readonly after = document.createElement("span");
  private readonly views = document.createElement("span");
  private readonly text = document.createElement("button");
  private readonly hex = document.createElement("button");

  constructor(root: HTMLElement, handlers: StatusBarHandlers) {
    this.progress.className = "status-progress";
    this.progress.hidden = true;
    this.progress.title = "Click to cancel";
    this.progress.addEventListener("click", () => handlers.onProgressClick());
    this.branch.addEventListener("click", () => handlers.onBranchClick());
    this.details.className = "status-details";
    this.encoding.className = "status-encoding";
    this.encoding.title = "Reopen or save with another encoding";
    this.encoding.addEventListener("click", () => handlers.onEncodingClick());
    this.details.append(this.before, this.encoding, this.after);
    this.views.className = "status-views";
    this.views.hidden = true;
    for (const [button, view, label, title] of [
      [this.text, "text", "Text", "Show as text"],
      [this.hex, "hex", "Hex", "Show as bytes, in the hex editor"],
    ] as const) {
      button.type = "button";
      button.textContent = label;
      button.title = title;
      button.addEventListener("click", () => handlers.onViewClick(view));
      this.views.append(button);
    }
    this.branch.className = "status-branch";
    this.branchName.className = "status-branch-name";
    this.branchCounts.className = "status-branch-counts";
    this.branch.append(this.branchName, this.branchCounts);
    this.branch.hidden = true;
    const right = document.createElement("span");
    right.className = "status-right";
    right.append(this.progress, this.views, this.details);
    const left = document.createElement("span");
    left.className = "status-left";
    left.append(this.branch, this.position);
    root.append(left, right);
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
    this.views.hidden = status?.switchable !== true;
    this.text.setAttribute("aria-pressed", String(!status?.hex));
    this.hex.setAttribute("aria-pressed", String(status?.hex !== undefined));
    if (status === null) {
      for (const part of [this.position, this.before, this.encoding, this.after]) {
        part.textContent = "";
      }
      return;
    }
    const { hex } = status;
    this.encoding.textContent = status.encoding ?? "UTF-8";
    if (hex) {
      const at = hex.offset.toString(16).toUpperCase();
      this.position.textContent = `Offset 0x${at} (${hex.offset}) of ${hex.length} bytes`;
      this.before.textContent = `${hex.insert ? "Insert" : "Overwrite"}    `;
      this.after.textContent = "";
      return;
    }
    let position = `Ln ${status.line}, Col ${status.column}`;
    if (status.selections > 1) position += ` (${status.selections} selections)`;
    else if (status.selectedChars > 0) position += ` (${status.selectedChars} selected)`;
    this.position.textContent = position;
    this.before.textContent = `${status.indent}    `;
    this.after.textContent = `    ${status.lineEnding}    ${status.language ?? "Plain Text"}`;
  }
}
