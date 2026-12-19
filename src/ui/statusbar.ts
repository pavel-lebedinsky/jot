import type { StatusBarPort, StatusInfo } from "../ports";

export class StatusBar implements StatusBarPort {
  private readonly position = document.createElement("span");
  private readonly details = document.createElement("span");

  constructor(root: HTMLElement) {
    this.details.className = "status-details";
    root.append(this.position, this.details);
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
