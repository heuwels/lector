import { describe, expect, it } from 'vitest';
import {
  DraftPipeline,
  type Draft,
  type DraftTransport,
  type PipelineStatus,
  type SaveFailure,
  type SaveOutcome,
  type Timers,
} from './save-pipeline';

/** Manual timers: nothing fires until the test says so. */
function manualTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  const timers: Timers = {
    set: (fn) => {
      const id = next++;
      pending.set(id, fn);
      return id;
    },
    clear: (handle) => {
      pending.delete(handle as number);
    },
  };
  return {
    timers,
    /** Fire every pending autosave timer. */
    fire() {
      const fns = [...pending.values()];
      pending.clear();
      for (const fn of fns) fn();
    },
    get count() {
      return pending.size;
    },
  };
}

interface Row {
  body: string;
  title: string | null;
  status: 'draft' | 'submitted';
  updatedAt: string;
}

/**
 * An in-memory journal API. Each request waits until the test releases it, so
 * a test can hold a create in flight, type, and then let it land.
 */
function fakeServer() {
  const rows = new Map<string, Row>();
  let clock = 0;
  const held: Array<() => void> = [];
  let hold = false;
  let failNext: SaveFailure | null = null;
  const calls: string[] = [];

  const stamp = () => `2026-10-01T00:00:${String(++clock).padStart(2, '0')}.000Z`;
  const wait = () =>
    hold ? new Promise<void>((resolve) => held.push(resolve)) : Promise.resolve();

  const transport: DraftTransport = {
    async create(id, draft) {
      calls.push(`create:${draft.text}`);
      await wait();
      if (failNext) {
        const failure = failNext;
        failNext = null;
        return { ok: false, failure };
      }
      const found = rows.get(id);
      if (found) {
        return {
          ok: true,
          value: {
            id,
            updatedAt: found.updatedAt,
            existing: { body: found.body, title: found.title },
          },
        };
      }
      const updatedAt = stamp();
      rows.set(id, {
        body: draft.text,
        title: draft.title.trim() || null,
        status: 'draft',
        updatedAt,
      });
      return { ok: true, value: { id, updatedAt } };
    },
    async update(id, draft, base, options): Promise<SaveOutcome<{ updatedAt: string }>> {
      calls.push(`update:${id}:${draft.text}${options.submit ? ':submit' : ''}`);
      await wait();
      if (failNext) {
        const failure = failNext;
        failNext = null;
        return { ok: false, failure };
      }
      const row = rows.get(id)!;
      if (base !== null && base !== row.updatedAt) {
        return {
          ok: false,
          failure: {
            kind: 'conflict',
            server: { body: row.body, title: row.title, updatedAt: row.updatedAt },
          },
        };
      }
      if (row.status === 'submitted') {
        return { ok: false, failure: { kind: 'refused', status: 400, message: 'submitted' } };
      }
      row.body = draft.text;
      row.title = draft.title.trim() || null;
      if (options.submit) row.status = 'submitted';
      row.updatedAt = stamp();
      return { ok: true, value: { updatedAt: row.updatedAt } };
    },
  };

  return {
    rows,
    calls,
    transport,
    holdRequests(on: boolean) {
      hold = on;
    },
    /** Let the oldest held request continue. */
    releaseOne() {
      held.shift()?.();
    },
    releaseAll() {
      while (held.length) held.shift()!();
    },
    get heldCount() {
      return held.length;
    },
    failNextWith(failure: SaveFailure) {
      failNext = failure;
    },
    /** Another tab or device writes the row. */
    writeElsewhere(id: string, body: string) {
      const row = rows.get(id)!;
      row.body = body;
      row.updatedAt = stamp();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(options: { entryId?: string; updatedAt?: string; saved?: Draft } = {}) {
  const server = fakeServer();
  const clock = manualTimers();
  const statuses: PipelineStatus[] = [];
  const saved: Array<{ entryId: string; draft: Draft; latest: boolean; updatedAt: string }> = [];
  const pipeline = new DraftPipeline({
    transport: server.transport,
    newEntryId: 'e1',
    timers: clock.timers,
    onStatus: (s) => statuses.push(s),
    onSaved: (info) => saved.push(info),
    ...options,
  });
  const last = () => statuses[statuses.length - 1];
  return { server, clock, pipeline, statuses, saved, last };
}

const type = (p: DraftPipeline, text: string, title = '') => p.edit({ text, title });

describe('DraftPipeline', () => {
  it('creates one entry, then updates it', async () => {
    const { server, clock, pipeline, last } = setup();
    type(pipeline, 'Hallo');
    clock.fire();
    await settle();
    type(pipeline, 'Hallo wêreld');
    clock.fire();
    await settle();
    expect([...server.rows.values()].map((r) => r.body)).toEqual(['Hallo wêreld']);
    expect(last()).toEqual({ state: 'saved' });
  });

  it('typing during the first create makes one entry with the full text (finding 1)', async () => {
    const { server, clock, pipeline, last, saved } = setup();
    server.holdRequests(true);
    type(pipeline, 'Hallo');
    clock.fire(); // the create is now in flight
    await settle();
    type(pipeline, 'Hallo wêreld'); // typed while the create is in flight
    clock.fire(); // the next autosave fires before the create answers
    await settle();
    // The newest text is not on the server yet, so the page never says saved here.
    expect(last()).toEqual({ state: 'dirty' });
    server.holdRequests(false);
    server.releaseAll();
    await settle();
    expect(server.rows.size).toBe(1);
    expect([...server.rows.values()][0].body).toBe('Hallo wêreld');
    expect(server.calls).toEqual(['create:Hallo', 'update:e1:Hallo wêreld']);
    expect(last()).toEqual({ state: 'saved' });
    // The first answer was not the latest, so it was never reported as the latest.
    expect(saved.map((s) => s.latest)).toEqual([false, true]);
  });

  it('typing during the create, with the create answering before the next timer', async () => {
    const { server, clock, pipeline } = setup();
    server.holdRequests(true);
    type(pipeline, 'Hallo');
    clock.fire();
    await settle();
    type(pipeline, 'Hallo wêreld');
    server.holdRequests(false);
    server.releaseAll();
    await settle();
    clock.fire();
    await settle();
    expect(server.rows.size).toBe(1);
    expect([...server.rows.values()][0].body).toBe('Hallo wêreld');
  });

  it('never has two requests in flight, and the newest text lands last', async () => {
    const { server, clock, pipeline, last } = setup({
      entryId: 'e1',
      updatedAt: 'u0',
      saved: { text: 'een', title: '' },
    });
    server.rows.set('e1', { body: 'een', title: null, status: 'draft', updatedAt: 'u0' });
    server.holdRequests(true);
    type(pipeline, 'een twee');
    clock.fire();
    await settle();
    type(pipeline, 'een twee drie');
    clock.fire();
    await settle();
    expect(server.heldCount).toBe(1);
    server.holdRequests(false);
    server.releaseAll();
    await settle();
    expect(server.rows.get('e1')!.body).toBe('een twee drie');
    expect(last()).toEqual({ state: 'saved' });
  });

  it('flush sends at once and reports whether the server holds the newest text', async () => {
    const { server, pipeline } = setup();
    type(pipeline, 'Vinnig');
    expect(await pipeline.flush()).toBe(true);
    expect([...server.rows.values()][0].body).toBe('Vinnig');
  });

  it('never sends a blank body over saved text', async () => {
    const { server, clock, pipeline } = setup({
      entryId: 'e1',
      updatedAt: 'u0',
      saved: { text: 'Lang teks', title: '' },
    });
    server.rows.set('e1', { body: 'Lang teks', title: null, status: 'draft', updatedAt: 'u0' });
    type(pipeline, '   ');
    clock.fire();
    await settle();
    expect(server.calls).toEqual([]);
    expect(server.rows.get('e1')!.body).toBe('Lang teks');
    expect(pipeline.isClean).toBe(false);
  });

  it('a failed save keeps the text, shows why, and the next edit retries', async () => {
    const { server, clock, pipeline, last } = setup();
    server.failNextWith({ kind: 'signed-out' });
    type(pipeline, 'Nie verloor nie');
    clock.fire();
    await settle();
    expect(last()).toEqual({ state: 'failed', failure: { kind: 'signed-out' } });
    expect(pipeline.draft.text).toBe('Nie verloor nie');
    expect(server.rows.size).toBe(0);
    type(pipeline, 'Nie verloor nie!');
    clock.fire();
    await settle();
    expect([...server.rows.values()][0].body).toBe('Nie verloor nie!');
    expect(last()).toEqual({ state: 'saved' });
  });

  it('a 409 from another tab stops the loop and keeps the local text', async () => {
    const { server, clock, pipeline, last } = setup({
      entryId: 'e1',
      updatedAt: 'u0',
      saved: { text: 'Begin', title: '' },
    });
    server.rows.set('e1', { body: 'Begin', title: null, status: 'draft', updatedAt: 'u0' });
    server.writeElsewhere('e1', 'Ander oortjie');
    type(pipeline, 'Hierdie oortjie');
    clock.fire();
    await settle();
    const status = last();
    expect(status.state).toBe('failed');
    expect(status.state === 'failed' && status.failure.kind).toBe('conflict');
    expect(server.rows.get('e1')!.body).toBe('Ander oortjie');
    // More typing does not overwrite the other tab while the conflict is open.
    type(pipeline, 'Hierdie oortjie, meer');
    clock.fire();
    await settle();
    expect(server.rows.get('e1')!.body).toBe('Ander oortjie');
    expect(pipeline.draft.text).toBe('Hierdie oortjie, meer');
  });

  it("resolveConflict('mine') writes the local text; 'theirs' returns the server copy", async () => {
    const mine = setup({ entryId: 'e1', updatedAt: 'u0', saved: { text: 'A', title: '' } });
    mine.server.rows.set('e1', { body: 'A', title: null, status: 'draft', updatedAt: 'u0' });
    mine.server.writeElsewhere('e1', 'B');
    type(mine.pipeline, 'C');
    mine.clock.fire();
    await settle();
    await mine.pipeline.resolveConflict('mine');
    expect(mine.server.rows.get('e1')!.body).toBe('C');
    expect(mine.last()).toEqual({ state: 'saved' });

    const theirs = setup({ entryId: 'e1', updatedAt: 'u0', saved: { text: 'A', title: '' } });
    theirs.server.rows.set('e1', { body: 'A', title: null, status: 'draft', updatedAt: 'u0' });
    theirs.server.writeElsewhere('e1', 'B');
    type(theirs.pipeline, 'C');
    theirs.clock.fire();
    await settle();
    expect(await theirs.pipeline.resolveConflict('theirs')).toEqual({ text: 'B', title: '' });
    expect(theirs.server.rows.get('e1')!.body).toBe('B');
    expect(theirs.pipeline.isClean).toBe(true);
  });

  it('a 409 caused by its own unread write (keepalive) is not shown as a conflict', async () => {
    const { server, clock, pipeline, last } = setup({
      entryId: 'e1',
      updatedAt: 'u0',
      saved: { text: 'A', title: '' },
    });
    server.rows.set('e1', { body: 'A', title: null, status: 'draft', updatedAt: 'u0' });
    type(pipeline, 'A B');
    // The tab hid; a keepalive write landed but its answer was never read.
    server.writeElsewhere('e1', 'A B');
    clock.fire();
    await settle();
    expect(last()).toEqual({ state: 'saved' });
    expect(pipeline.updatedAt).toBe(server.rows.get('e1')!.updatedAt);
  });

  it('finish waits for the in-flight create and submits the newest text once', async () => {
    const { server, clock, pipeline } = setup();
    server.holdRequests(true);
    type(pipeline, 'Klaar');
    clock.fire();
    await settle();
    type(pipeline, 'Klaar nou');
    const finished = pipeline.finish();
    server.holdRequests(false);
    server.releaseAll();
    expect(await finished).toEqual({ ok: true, id: 'e1' });
    expect(server.rows.size).toBe(1);
    expect(server.rows.get('e1')).toMatchObject({ body: 'Klaar nou', status: 'submitted' });
    // An edit after finish is ignored.
    type(pipeline, 'later');
    expect(clock.count).toBe(0);
  });

  it('a create sent again (answer lost) finds the same row and then updates it', async () => {
    const { server, clock, pipeline, last } = setup();
    // An earlier send of this page landed, but its answer never came back.
    server.rows.set('e1', { body: 'Hal', title: null, status: 'draft', updatedAt: 'u0' });
    type(pipeline, 'Hallo');
    clock.fire();
    await settle();
    expect(server.rows.size).toBe(1);
    expect(server.rows.get('e1')!.body).toBe('Hallo');
    expect(last()).toEqual({ state: 'saved' });
  });

  it('flushForExit sends with keepalive, and also sends the newest text when a save is in flight', async () => {
    const server = fakeServer();
    const sent: Array<{ text: string; keepalive?: boolean }> = [];
    const transport: DraftTransport = {
      create: server.transport.create,
      update: (id, draft, base, options) => {
        sent.push({ text: draft.text, keepalive: options.keepalive });
        return server.transport.update(id, draft, base, options);
      },
    };
    server.rows.set('e1', { body: 'A', title: null, status: 'draft', updatedAt: 'u0' });
    const clock = manualTimers();
    const pipeline = new DraftPipeline({
      transport,
      timers: clock.timers,
      entryId: 'e1',
      updatedAt: 'u0',
      saved: { text: 'A', title: '' },
    });
    type(pipeline, 'A B');
    pipeline.flushForExit();
    await settle();
    expect(sent).toEqual([{ text: 'A B', keepalive: true }]);

    server.holdRequests(true);
    type(pipeline, 'A B C');
    clock.fire();
    await settle();
    type(pipeline, 'A B C D');
    pipeline.flushForExit();
    expect(sent.map((s) => s.text)).toEqual(['A B', 'A B C', 'A B C D']);
    expect(sent[2].keepalive).toBe(true);
  });

  it('a page left mid-save still reports the save for the device copy, but not its status', async () => {
    const { server, clock, pipeline, statuses, saved } = setup();
    server.holdRequests(true);
    type(pipeline, 'Weg');
    clock.fire();
    await settle();
    const before = statuses.length;
    pipeline.dispose();
    server.holdRequests(false);
    server.releaseAll();
    await settle();
    expect(statuses.length).toBe(before);
    expect(saved).toEqual([
      {
        entryId: 'e1',
        draft: { text: 'Weg', title: '' },
        latest: true,
        updatedAt: expect.any(String),
      },
    ]);
  });
});
