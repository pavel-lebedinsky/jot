import type { Manifest } from "./types";

export interface SessionWriter {
  saveBuffer(id: string, contents: string): Promise<void>;
  saveManifest(manifest: Manifest): Promise<void>;
}

export interface SessionSource {
  manifest(): Manifest;
  /** Current text of a tab with unsaved changes, or `null` if it is clean or gone. */
  unsavedContent(id: string): string | null;
}

export interface PersisterOptions {
  /** Upper bound on how long a change waits before reaching disk. */
  delayMs: number;
  onError(error: unknown): void;
}

/**
 * Keeps the on-disk session in step with the editor.
 *
 * Changes are coalesced: the first change starts a timer, and when it fires
 * everything pending is written at once. The timer is not reset by later
 * changes, so continuous typing still reaches disk every `delayMs`, which
 * bounds what a crash or force-quit can lose.
 *
 * Writes run strictly in order, buffers before the manifest that refers to
 * them; the backend relies on that order when pruning stale buffers.
 */
export class SessionPersister {
  private readonly pendingBuffers = new Set<string>();
  private manifestPending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly writer: SessionWriter,
    private readonly source: SessionSource,
    private readonly options: PersisterOptions,
  ) {}

  /** The text of tab `id` changed. */
  contentChanged(id: string): void {
    this.pendingBuffers.add(id);
    this.stateChanged();
  }

  /** Tabs, their order, the active tab, a path or a cursor changed. */
  stateChanged(): void {
    this.manifestPending = true;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.writePending();
    }, this.options.delayMs);
  }

  /** Writes everything pending now; resolves once all writes have finished. */
  flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.writePending();
    return this.queue;
  }

  private writePending(): void {
    if (!this.manifestPending) return;

    // Snapshot synchronously so the writes describe one consistent moment.
    const buffers: [string, string][] = [];
    for (const id of this.pendingBuffers) {
      const contents = this.source.unsavedContent(id);
      if (contents !== null) buffers.push([id, contents]);
    }
    const manifest = this.source.manifest();
    this.pendingBuffers.clear();
    this.manifestPending = false;

    this.queue = this.queue.then(async () => {
      try {
        for (const [id, contents] of buffers) {
          await this.writer.saveBuffer(id, contents);
        }
        await this.writer.saveManifest(manifest);
      } catch (error) {
        this.options.onError(error);
      }
    });
  }
}
