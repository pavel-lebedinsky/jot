// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { Picker } from "./picker";

describe("asking for a line of text", () => {
  const enter = (input: HTMLInputElement) =>
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));

  it("hides a secret while it is typed and does not leave it behind", async () => {
    const picker = new Picker(document.body, () => {});
    const input = document.querySelector("input") as HTMLInputElement;

    const answer = picker.ask({ placeholder: "Password", secret: true });
    expect(input.type).toBe("password");
    input.value = "s3cret";
    enter(input);

    expect(await answer).toBe("s3cret");
    expect([input.type, input.value]).toEqual(["text", ""]);
  });
});
