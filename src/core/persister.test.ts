import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionPersister, type SessionSource, type SessionWriter } from "./persister";
import { DEFAULT_WORKSPACE, MANIFEST_VERSION, type Manifest } from "./types";

const DELAY = 100;

class RecordingWriter implements SessionWriter {
  readonly calls: string[] = [];
  failNext = false;

  saveBuffer(id: string, contents: string): Promise<void> {
    return this.record(`buffer ${id}=${contents}`);
  }

  saveManifest(manifest: Manifest): Promise<void> {
    return this.record(`manifest [${manifest.tabs.map((t) => t.id).join(",")}]`);
  }

  private async record(call: string): Promise<void> {
    await Promise.resolve();
    if (this.failNext) {
      this.failNext = false;
      throw new Error(`failed: ${call}`);
    }
    this.calls.push(call);
  }
}

describe("SessionPersister", () => {
  let writer: RecordingWriter;
  let texts: Map<string, string>;
  let errors: unknown[];
  let persister: SessionPersister;

  beforeEach(() => {
    vi.useFakeTimers();
    writer = new RecordingWriter();
    texts = new Map();
    errors = [];
    const source: SessionSource = {
      manifest: () => ({
        version: MANIFEST_VERSION,
        activeTabId: null,
        workspace: DEFAULT_WORKSPACE,
        tabs: [...texts.keys()].map((id) => ({
          id,
          path: null,
          dirty: true,
          selection: null,
          scrollAnchor: null,
          diskModified: null,
        })),
      }),
      unsavedContent: (id) => texts.get(id) ?? null,
    };
    persister = new SessionPersister(writer, source, {
      delayMs: DELAY,
      onError: (error) => errors.push(error),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes nothing until something changes", async () => {
    await vi.advanceTimersByTimeAsync(DELAY * 5);
    await persister.flush();
    expect(writer.calls).toEqual([]);
  });

  it("coalesces changes into one write after the delay", async () => {
    texts.set("a", "h");
    persister.contentChanged("a");
    texts.set("a", "hi");
    persister.contentChanged("a");
    persister.stateChanged();

    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(writer.calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(writer.calls).toEqual(["buffer a=hi", "manifest [a]"]);
  });

  it("does not postpone writes while changes keep coming", async () => {
    texts.set("a", "x");
    for (let i = 0; i < 10; i++) {
      persister.contentChanged("a");
      await vi.advanceTimersByTimeAsync(DELAY / 4);
    }
    expect(writer.calls.filter((c) => c.startsWith("manifest")).length).toBeGreaterThanOrEqual(2);
  });

  it("writes buffers before the manifest that refers to them", async () => {
    texts.set("a", "1");
    texts.set("b", "2");
    persister.contentChanged("a");
    persister.contentChanged("b");
    await persister.flush();
    expect(writer.calls).toEqual(["buffer a=1", "buffer b=2", "manifest [a,b]"]);
  });

  it("skips buffers of tabs that are clean or closed", async () => {
    persister.contentChanged("gone");
    await persister.flush();
    expect(writer.calls).toEqual(["manifest []"]);
  });

  it("flush writes immediately and cancels the timer", async () => {
    texts.set("a", "now");
    persister.contentChanged("a");
    await persister.flush();
    expect(writer.calls).toEqual(["buffer a=now", "manifest [a]"]);

    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(writer.calls).toHaveLength(2);
  });

  it("reports errors and keeps working", async () => {
    texts.set("a", "1");
    writer.failNext = true;
    persister.contentChanged("a");
    await persister.flush();
    expect(errors).toHaveLength(1);

    persister.contentChanged("a");
    await persister.flush();
    expect(writer.calls).toEqual(["buffer a=1", "manifest [a]"]);
  });
});
