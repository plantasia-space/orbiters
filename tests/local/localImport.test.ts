// Importing: what is skipped and why, when the app asks instead of just starting, and a dropped
// file that matches a missing entry going back to its card instead of becoming a duplicate.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { FileRef } from '../../src/local/localFileAccess';
import type { AnalysedLoudness, AnalysisJob } from '../../src/local/analysis/localAnalysisQueue';
import type { PeaksDocument } from '../../src/local/analysis/peaks';

const analysis = vi.hoisted(() => ({ queued: [] as string[], jobs: [] as AnalysisJob[], state: { jobs: {} as Record<string, unknown>, running: false, done: 0, total: 0, active: null, queued: [] } }));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn((job: AnalysisJob) => { analysis.queued.push(job.id); analysis.jobs.push(job); }),
  cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: (id: string) => analysis.state.jobs[id] ?? null,
  subscribeToAnalysis: () => () => {},
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/api/dataManager/loaders', () => ({ fetchTrackRelease: vi.fn(async () => null) }));

let lib: typeof import('../../src/local/localLibrary');
let access: typeof import('../../src/local/localFileAccess');

beforeEach(async () => {
  vi.resetModules();
  analysis.queued.length = 0;
  analysis.jobs.length = 0;
  globalThis.indexedDB = new IDBFactory();
  globalThis.URL.createObjectURL = vi.fn(() => 'blob:x');
  globalThis.URL.revokeObjectURL = vi.fn();
  access = await import('../../src/local/localFileAccess');
  lib = await import('../../src/local/localLibrary');
  lib.resetLocalLibraryForTests();
  access.resetLocalFileAccessForTests();
  const store = await import('../../src/local/localLibraryStore');
  store.resetLocalLibraryStoreForTests();
});

const ref = (name: string, size = 100): FileRef => ({ kind: 'file', name, size, lastModified: 1, mimeType: null, file: new Blob([new Uint8Array(size)]) as File });

describe('importing local files', () => {
  it('adds what it can, names what it skipped, and starts a small drop in the background', async () => {
    const result = await lib.importLocalFiles([ref('a.wav'), ref('b.wma'), ref('c.txt'), ref('d.mp3')]);
    expect(result.added.map((e) => e.name)).toEqual(['a.wav', 'd.mp3']);
    expect(result.skipped).toEqual([
      { name: 'b.wma', reason: 'unsupported-audio' },
      { name: 'c.txt', reason: 'not-audio' },
    ]);
    expect(analysis.queued).toEqual(result.added.map((e) => e.id));
    expect(lib.listLocalLibrary()).toHaveLength(2);
    result.added.forEach((e) => expect(e.id.startsWith('local:')).toBe(true));
  });

  it('analyses a folder-sized drop in the background, asking nothing', async () => {
    const refs = Array.from({ length: 60 }, (_, i) => ref(`t${i}.wav`, 400 + i));
    const result = await lib.importLocalFiles(refs);
    // Every one of them, straight away, in the order dropped. The queue runs them one at a time.
    expect(result.added).toHaveLength(60);
    expect(analysis.queued).toEqual(result.added.map((e) => e.id));
  });

  it('treats one file exactly as it treats sixty', async () => {
    const result = await lib.importLocalFiles([ref('one.flac')]);
    expect(analysis.queued).toEqual([result.added[0].id]);
  });

  it('re-attaches a dropped file to a missing entry by name and size, keeping its analysis', async () => {
    const first = await lib.importLocalFiles([ref('take.wav', 555)]);
    const id = first.added[0].id;
    const store = await import('../../src/local/localLibraryStore');
    await store.patchLocalEntry(id, { peaks: { version: 2, data: [] } as unknown as PeaksDocument, durationSec: 3, analysis: 'coarse' });
    access.forgetSessionFile(id);
    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    expect(lib.localStatusOf(id)).toBe('missing');
    analysis.queued.length = 0;

    const again = await lib.importLocalFiles([ref('take.wav', 555)]);
    expect(again.added).toEqual([]);
    expect(again.reattached.map((e) => e.id)).toEqual([id]);
    expect(lib.localStatusOf(id)).toBe(lib.LOCAL_STATUS.READY);
    expect(lib.listLocalLibrary()).toHaveLength(1);
    expect(analysis.queued).toEqual([]);
  });

  // A remembered handle whose permission has lapsed reads as `permission`, not `missing`, and
  // dropping the file again is the designed way back for that too — the drop carries a live File
  // that needs no permission at all. Recognising the entry and then not taking the file would
  // leave the card dimmed while saying it was already here.
  it('re-attaches to an entry whose permission has lapsed, not only a missing one', async () => {
    const first = await lib.importLocalFiles([ref('take.wav', 555)]);
    const id = first.added[0].id;
    const store = await import('../../src/local/localLibraryStore');
    // A handle the browser will no longer read without asking — the shape a restart leaves.
    await store.patchLocalEntry(id, {
      handle: { kind: 'file', name: 'take.wav', queryPermission: undefined } as unknown as FileSystemFileHandle,
      copied: false,
    });
    access.forgetSessionFile(id);
    lib.resetLocalLibraryForTests();
    await lib.bootLocalLibrary();
    const stranded = lib.localStatusOf(id);
    expect(['permission', 'missing']).toContain(stranded);

    const again = await lib.importLocalFiles([ref('take.wav', 555)]);
    expect(again.added).toEqual([]);
    expect(again.alreadyHere).toEqual([]);
    expect(again.reattached.map((e) => e.id)).toEqual([id]);
    // Reachable again — analysing, because this one had no waveform yet, which is the point:
    // the drop handed it a file it could read instead of leaving the card stranded.
    expect([lib.LOCAL_STATUS.PERMISSION, lib.LOCAL_STATUS.MISSING]).not.toContain(lib.localStatusOf(id));
  });

  it('removes an entry and forgets its byte source', async () => {
    const { hasLocalByteSource } = await import('../../src/local/localByteSources');
    const result = await lib.importLocalFiles([ref('gone.wav')]);
    const id = result.added[0].id;
    expect(hasLocalByteSource(id)).toBe(true);
    await lib.removeLocalEntry(id);
    expect(hasLocalByteSource(id)).toBe(false);
    expect(lib.listLocalLibrary()).toEqual([]);
  });
});

describe('scoping to a collection', () => {
  it('shows a file only in the collection it was dropped into', async () => {
    await lib.importLocalFiles([ref('one.wav')], { scope: 'col-1' });
    await lib.importLocalFiles([ref('two.wav')], { scope: 'col-2' });
    expect(lib.listLocalLibrary('col-1').map((e) => e.name)).toEqual(['one.wav']);
    expect(lib.listLocalLibrary('col-2').map((e) => e.name)).toEqual(['two.wav']);
    expect(lib.readLocalLibrarySummary('col-1').total).toBe(1);
    expect(lib.listAllLocalEntries()).toHaveLength(2);
  });
});

describe('matching a file to an entry', () => {
  it('needs the same name, size and — when both know it — modification time', () => {
    const entry = { name: 'take.wav', size: 10, lastModified: 100 };
    expect(access.refMatchesEntry({ name: 'take.wav', size: 10, lastModified: 100 }, entry)).toBe(true);
    expect(access.refMatchesEntry({ name: 'take.wav', size: 10, lastModified: 200 }, entry)).toBe(false);
    expect(access.refMatchesEntry({ name: 'take.wav', size: 10, lastModified: null }, entry)).toBe(true);
    expect(access.refMatchesEntry({ name: 'take.wav', size: 11, lastModified: 100 }, entry)).toBe(false);
  });
});

describe('classifying files', () => {
  it('knows unsupported audio from not-audio, and takes aiff', () => {
    expect(access.classifyFile({ name: 'x.wma' })).toBe('unsupported-audio');
    expect(access.classifyFile({ name: 'x.aif' })).toBe('ok');
    expect(access.classifyFile({ name: 'noext', mimeType: 'audio/aiff' })).toBe('ok');
    expect(access.classifyFile({ name: 'x.pdf' })).toBe('not-audio');
    expect(access.classifyFile({ name: 'x.WAV' })).toBe('ok');
    expect(access.classifyFile({ name: 'noext', mimeType: 'audio/ogg' })).toBe('ok');
  });
});

describe('a folder big enough to be a wait', () => {
  it('recognises a file the same drop already added, without scanning the library once per file', async () => {
    const twice = [ref('same.wav', 400), ref('same.wav', 400), ref('other.wav', 400)];
    const result = await lib.importLocalFiles(twice, { scope: 'c1' });
    expect(result.added).toHaveLength(2);
    expect(result.alreadyHere).toHaveLength(1);
    expect(lib.listLocalLibrary('c1')).toHaveLength(2);
  });

  it('counts every card state in one pass over the scope', async () => {
    const refs = Array.from({ length: 200 }, (_, i) => ref(`t${i}.wav`, 400 + i));
    await lib.importLocalFiles(refs, { scope: 'c1' });
    const summary = lib.readLocalLibrarySummary('c1');
    expect(summary.total).toBe(200);
    expect(summary.missing).toBe(0);
    expect(summary.needPermission).toBe(0);
    expect(summary.sessionOnly).toBe(0);
  });
});

// Nothing re-runs on its own once a file is done. When the analysis itself learns something new —
// a tempo, where an older import stored none — asking again by hand is the only way to get it, so
// "analyse again" has to work on exactly the entries "analyse before it plays" refuses.
describe('analysing a file again', () => {
  /** Drive a queued job through the passes, so the entry ends where a real import ends. */
  async function finish(id: string, { tempoBpm = 124.5 } = {}) {
    const job = (analysis.jobs.find((j) => j.id === id))!;
    const peaks: PeaksDocument = { version: 2, channels: 1, sample_rate: 48000, samples_per_pixel: 2400, bits: 8, length: 1, data: [-2, 3] };
    await job.onCoarse!({ peaks, durationSec: 61 });
    await job.onTempo!({ tempoBpm });
    await job.onDone!({ loudness: { integratedLufs: -14, truePeakDb: -1, playbackGainDb: 0, maxAllowableGainDb: 1 } as AnalysedLoudness, durationSec: 61 });
  }

  it('re-queues an entry whose analysis already finished', async () => {
    const { added } = await lib.importLocalFiles([ref('done.wav')]);
    const id = added[0].id;
    await finish(id);
    expect(lib.listLocalLibrary().find((e) => e.id === id)!.peaks).toBeTruthy();
    analysis.queued.length = 0;

    await lib.reanalyseLocalEntry(id);
    expect(analysis.queued).toEqual([id]);
  });

  it('does what "analyse before it plays" refuses to do on a finished entry', async () => {
    const { added } = await lib.importLocalFiles([ref('played.wav')]);
    const id = added[0].id;
    await finish(id);
    analysis.queued.length = 0;

    // `ensureLocalEntryAnalysed` stops the moment it finds peaks — it is there to get a file ready
    // to play, not to redo it. If these two ever collapse into one function, this is what breaks.
    lib.ensureLocalEntryAnalysed(id);
    expect(analysis.queued).toEqual([]);

    await lib.reanalyseLocalEntry(id);
    expect(analysis.queued).toEqual([id]);
  });

  it('leaves no card stranded when a re-analysis fails', async () => {
    const { added } = await lib.importLocalFiles([ref('breaks.wav')]);
    const id = added[0].id;
    await finish(id);

    await lib.reanalyseLocalEntry(id);
    const job = (analysis.jobs.filter((j) => j.id === id).pop())!;
    await job.onError!(new Error('the decoder gave up'));

    // The previous reading is still this file's, so the card is not condemned — but it must be put
    // BACK, not just spared. Left PENDING with no job coming it would read "analysing" for ever.
    const entry = (lib.listLocalLibrary().find((e) => e.id === id))!;
    expect(entry.analysis).toBe('ready');
    expect(entry.peaks).toBeTruthy();
    expect(lib.localStatusOf(id)).toBe('ready');
  });

  it('still condemns a FIRST analysis that fails', async () => {
    const { added } = await lib.importLocalFiles([ref('bad.wav')]);
    const id = added[0].id;
    const job = (analysis.jobs.find((j) => j.id === id))!;
    await job.onError!(new Error('not audio after all'));

    expect(lib.listLocalLibrary().find((e) => e.id === id)!.analysis).toBe('failed');
  });

  it('keeps the old waveform and tempo until the new ones land', async () => {
    const { added } = await lib.importLocalFiles([ref('playing.wav')]);
    const id = added[0].id;
    await finish(id, { tempoBpm: 100 });

    await lib.reanalyseLocalEntry(id);
    // Clearing these up front would strip the waveform off a card that may be playing right now.
    const entry = (lib.listLocalLibrary().find((e) => e.id === id))!;
    expect(entry.peaks).toBeTruthy();
    expect(entry.tempoBpm).toBe(100);
  });
});
