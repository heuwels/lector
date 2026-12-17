/**
 * The journal draft save pipeline (#616). One instance per page the learner
 * writes on. Pure logic, no React and no fetch, so the races are testable
 * with fake transports and fake timers.
 *
 * Rules:
 * - Single flight: at most one request for this page is in flight. Edits made
 *   meanwhile are sent by the next pass of the same loop.
 * - Each pass reads the CURRENT entry id, text, title and updatedAt when it
 *   sends, never values captured at keystroke time.
 * - The first pass of a new page creates the entry once. Later passes update it.
 * - The status is "saved" only when the server holds the latest edit.
 * - A write sends the updatedAt it last saw. A 409 from another tab or device
 *   stops the loop and waits for the learner to choose (see resolveConflict).
 */

export interface Draft {
  text: string;
  title: string;
}

export interface ServerCopy {
  body: string;
  title: string | null;
  updatedAt: string;
}

export type SaveFailure =
  | { kind: 'conflict'; server: ServerCopy }
  | { kind: 'signed-out' }
  | { kind: 'subscription' }
  | { kind: 'plan-limit' }
  | { kind: 'offline' }
  | { kind: 'refused'; status: number; message: string };

export type SaveOutcome<T> = { ok: true; value: T } | { ok: false; failure: SaveFailure };

export interface SendOptions {
  /** Let the request outlive the page (pagehide / tab hidden). */
  keepalive?: boolean;
}

export interface CreatedEntry {
  id: string;
  updatedAt: string;
  /** Set when the id was already on the server: a resend of an earlier create. */
  existing?: { body: string; title: string | null };
}

export interface DraftTransport {
  /** Create the entry under `id`. Idempotent: a resend returns the row it made. */
  create(id: string, draft: Draft, options: SendOptions): Promise<SaveOutcome<CreatedEntry>>;
  update(
    id: string,
    draft: Draft,
    baseUpdatedAt: string | null,
    options: SendOptions & { submit?: boolean },
  ): Promise<SaveOutcome<{ updatedAt: string }>>;
}

export type PipelineStatus =
  | { state: 'idle' }
  | { state: 'dirty' }
  | { state: 'saving' }
  | { state: 'saved' }
  | { state: 'finished' }
  | { state: 'failed'; failure: SaveFailure };

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface PipelineOptions {
  transport: DraftTransport;
  /** The entry this page edits, or null for a page that is not on the server yet. */
  entryId?: string | null;
  /** The id a new page gets on the server. Required when entryId is null. */
  newEntryId?: string;
  /** The updatedAt of the server copy the editor opened. */
  updatedAt?: string | null;
  /** The text the server holds for this entry, so an unchanged page is not sent again. */
  saved?: Draft | null;
  delayMs?: number;
  timers?: Timers;
  onStatus?: (status: PipelineStatus) => void;
  onEntryCreated?: (id: string, updatedAt: string) => void;
  /** Called each time the server confirms a draft. `latest` is true when it is the newest edit. */
  onSaved?: (info: { entryId: string; draft: Draft; updatedAt: string; latest: boolean }) => void;
}

export const AUTOSAVE_DELAY_MS = 3000;

const defaultTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function sameDraft(server: { body: string; title: string | null }, draft: Draft): boolean {
  return server.body === draft.text && (server.title ?? '') === draft.title.trim();
}

export class DraftPipeline {
  private readonly transport: DraftTransport;
  private readonly delayMs: number;
  private readonly timers: Timers;
  private readonly options: PipelineOptions;

  private entry: string | null;
  private serverUpdatedAt: string | null;
  private latest: Draft;
  private version = 0;
  private savedVersion = 0;
  private submitWanted = false;
  private submitted = false;
  private failure: SaveFailure | null = null;
  private timer: unknown = null;
  private running: Promise<void> | null = null;
  private disposed = false;
  private status: PipelineStatus = { state: 'idle' };

  constructor(options: PipelineOptions) {
    this.options = options;
    this.transport = options.transport;
    this.delayMs = options.delayMs ?? AUTOSAVE_DELAY_MS;
    this.timers = options.timers ?? defaultTimers;
    this.entry = options.entryId ?? null;
    this.serverUpdatedAt = options.updatedAt ?? null;
    this.latest = options.saved ?? { text: '', title: '' };
  }

  get entryId(): string | null {
    return this.entry;
  }

  get updatedAt(): string | null {
    return this.serverUpdatedAt;
  }

  get currentStatus(): PipelineStatus {
    return this.status;
  }

  get draft(): Draft {
    return this.latest;
  }

  /** True when the server holds every edit of this page. */
  get isClean(): boolean {
    return this.version === this.savedVersion;
  }

  get isInFlight(): boolean {
    return this.running !== null;
  }

  /** Record an edit and send it after the autosave delay. */
  edit(draft: Draft): void {
    if (this.disposed || this.submitted) return;
    this.latest = { text: draft.text, title: draft.title };
    this.version += 1;
    this.cancelTimer();
    // A conflict waits for the learner's choice. Other failures retry on the next edit.
    if (this.failure?.kind === 'conflict') return;
    this.failure = null;
    this.setStatus({ state: 'dirty' });
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.kick({});
    }, this.delayMs);
  }

  /**
   * Send the newest edit now and wait for it. True when the server then holds
   * the newest edit. A failure other than a conflict is retried by this call.
   */
  async flush(options: SendOptions = {}): Promise<boolean> {
    this.cancelTimer();
    if (this.failure && this.failure.kind !== 'conflict') this.failure = null;
    await this.kick(options);
    // An edit made while the last pass was in flight is sent by the same loop.
    return this.isClean && this.failure === null;
  }

  /**
   * The page is going away (pagehide, tab hidden). Send with keepalive so the
   * request outlives the page. When a request is already in flight, also send
   * the newest edit at once: the in-flight loop cannot run again before unload.
   */
  flushForExit(): void {
    this.cancelTimer();
    if (this.isClean || this.submitted || this.failure?.kind === 'conflict') return;
    if (!this.running) {
      if (this.failure) this.failure = null;
      void this.kick({ keepalive: true });
      return;
    }
    if (this.entry && this.latest.text.trim()) {
      // Fire and forget. If the page stays, the loop sees the server copy match
      // the newest edit and takes it as its own write (see the 409 handling).
      void this.transport
        .update(this.entry, this.latest, this.serverUpdatedAt, { keepalive: true })
        .catch(() => undefined);
    }
  }

  /** Save the newest text and mark the entry finished. */
  async finish(): Promise<{ ok: true; id: string } | { ok: false; failure: SaveFailure | null }> {
    if (this.submitted && this.entry) return { ok: true, id: this.entry };
    if (!this.latest.text.trim()) return { ok: false, failure: null };
    this.cancelTimer();
    if (this.failure && this.failure.kind !== 'conflict') this.failure = null;
    this.submitWanted = true;
    await this.kick({});
    if (this.submitted && this.entry) return { ok: true, id: this.entry };
    this.submitWanted = false;
    return { ok: false, failure: this.failure };
  }

  /**
   * Settle a 409. 'theirs' takes the server copy and returns it for the
   * editor. 'mine' writes the learner's text over the newer server copy.
   */
  async resolveConflict(choice: 'mine' | 'theirs'): Promise<Draft | null> {
    const failure = this.failure;
    if (failure?.kind !== 'conflict') return null;
    this.failure = null;
    this.serverUpdatedAt = failure.server.updatedAt;
    if (choice === 'theirs') {
      this.latest = { text: failure.server.body, title: failure.server.title ?? '' };
      this.version += 1;
      this.savedVersion = this.version;
      this.setStatus({ state: 'saved' });
      this.options.onSaved?.({
        entryId: this.entry!,
        draft: this.latest,
        updatedAt: failure.server.updatedAt,
        latest: true,
      });
      return this.latest;
    }
    await this.kick({});
    return null;
  }

  /** Stop the timer and silence the callbacks. An in-flight request still finishes. */
  dispose(): void {
    this.cancelTimer();
    this.disposed = true;
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private setStatus(status: PipelineStatus): void {
    this.status = status;
    if (!this.disposed) this.options.onStatus?.(status);
  }

  private kick(options: SendOptions): Promise<void> {
    if (!this.running) {
      this.running = this.loop(options).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  private async loop(options: SendOptions): Promise<void> {
    for (;;) {
      if (this.failure) return;
      const version = this.version;
      const draft = this.latest;
      const submit = this.submitWanted;
      if (version === this.savedVersion && !submit) {
        this.setStatus(
          this.submitted ? { state: 'finished' } : { state: version ? 'saved' : 'idle' },
        );
        return;
      }
      // Never send a blank page: a blank body must not replace saved text.
      if (!draft.text.trim()) {
        this.setStatus({ state: this.entry ? 'dirty' : 'idle' });
        return;
      }
      this.setStatus({ state: 'saving' });

      let outcome: SaveOutcome<{
        updatedAt: string;
        id?: string;
        existing?: CreatedEntry['existing'];
      }>;
      try {
        outcome = this.entry
          ? await this.transport.update(this.entry, draft, this.serverUpdatedAt, {
              ...options,
              submit,
            })
          : await this.transport.create(this.options.newEntryId!, draft, options);
      } catch {
        outcome = { ok: false, failure: { kind: 'offline' } };
      }

      if (!outcome.ok) {
        const failure = outcome.failure;
        if (failure.kind === 'conflict' && !submit) {
          // A write of this page whose answer we never read (keepalive, a lost
          // response) also moves updatedAt. Same text means it is our own write.
          const match = sameDraft(failure.server, this.latest)
            ? this.version
            : sameDraft(failure.server, draft)
              ? version
              : null;
          if (match !== null) {
            this.serverUpdatedAt = failure.server.updatedAt;
            this.markSaved(
              match,
              failure.server.updatedAt,
              match === this.version ? this.latest : draft,
            );
            continue;
          }
        }
        if (failure.kind === 'conflict' && submit && sameDraft(failure.server, draft)) {
          this.serverUpdatedAt = failure.server.updatedAt;
          continue;
        }
        this.failure = failure;
        this.setStatus({ state: 'failed', failure });
        return;
      }

      const created = !this.entry && outcome.value.id;
      if (created) {
        this.entry = outcome.value.id!;
        this.serverUpdatedAt = outcome.value.updatedAt;
        this.options.onEntryCreated?.(this.entry, this.serverUpdatedAt);
        // A resend found an earlier create with other text: the next pass updates it.
        const existing = outcome.value.existing;
        if (existing && !sameDraft(existing, draft)) continue;
      } else {
        this.serverUpdatedAt = outcome.value.updatedAt;
        if (submit) {
          this.submitted = true;
          this.submitWanted = false;
        }
      }
      this.markSaved(version, outcome.value.updatedAt, draft);
    }
  }

  private markSaved(version: number, updatedAt: string, draft: Draft): void {
    if (version > this.savedVersion) this.savedVersion = version;
    // Storage callbacks run after dispose too: a page the learner left can
    // still finish its save, and its device copy must then go.
    if (this.entry) {
      this.options.onSaved?.({
        entryId: this.entry,
        draft,
        updatedAt,
        latest: this.savedVersion === this.version,
      });
    }
  }
}
