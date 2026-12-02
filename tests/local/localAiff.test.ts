// AIFF in the local library: which drops are asked about, and what "convert" and "skip" import.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { installFakeOpfs, uninstallFakeOpfs } from './fakeOpfs';

const analysis = vi.hoisted(() => ({ queued: [] as string[], state: { jobs: {}, running: false, done: 0, total: 0, active: null, queued: [] } }));
vi.mock('../../src/local/analysis/localAnalysisQueue', () => ({
  enqueueAnalysis: vi.fn((job: { id: string }) => { analysis.queued.push(job.id); }),
  cancelAnalysis: vi.fn(),
  readQueueState: () => analysis.state,
  readJobState: () => null,
  subscribeToAnalysis: () => () => {},
  isAnalysisRunning: () => false,
}));
vi.mock('../../src/api/httpClient', () => ({ resolveApiBase: () => 'https://api.test', fetchJsonFromApi: vi.fn() }));
vi.mock('../../src/api/dataManager/loaders', () => ({ fetchTrackRelease: vi.fn(async () => null) }));

type Lib = typeof import('../../src/local/localLibrary');
type Access = typeof import('../../src/local/localFileAccess');
let lib: Lib;
let access: Access;

/** Whether the stand-in browser decodes AIFF itself (Safari) or not (Chrome, Firefox). */
let nativeAiff = false;

class FakeOfflineContext {
  sampleRate = 44100;
  async decodeAudioData() {
    if (nativeAiff) return { length: 8 };
    throw new Error('EncodingError');
  }
}

beforeEach(async () => {
  vi.resetModules();
  analysis.queued.length = 0;
  nativeAiff = false;
  vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
  installFakeOpfs();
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

afterEach(() => {
  uninstallFakeOpfs();
  vi.unstubAllGlobals();
});

/** A 16-bit stereo AIFF of `frames` frames at 44.1 kHz; AIFF-C with `compression`. */
function aiffBytes(frames: number, compression?: string): Uint8Array {
  const commBytes = compression ? 22 : 18;
  const out = new Uint8Array(12 + 8 + commBytes + 16 + frames * 4);
  const view = new DataView(out.buffer);
  const ascii = (at: number, text: string) => [...text].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
  ascii(0, 'FORM');
  view.setUint32(4, out.length - 8);
  ascii(8, compression ? 'AIFC' : 'AIFF');
  ascii(12, 'COMM');
  view.setUint32(16, commBytes);
  view.setUint16(20, 2);
  view.setUint32(22, frames);
  view.setUint16(26, 16);
  out.set([0x40, 0x0e, 0xac, 0x44], 28); // 44100 as an 80-bit extended float
  if (compression) ascii(38, compression);
  const ssnd = 20 + commBytes;
  ascii(ssnd, 'SSND');
  view.setUint32(ssnd + 4, 8 + frames * 4);
  for (let i = 0; i < frames * 2; i++) view.setInt16(ssnd + 16 + i * 2, i * 100);
  return out;
}

const ref = (name: string, bytes: Uint8Array) => ({
  kind: 'file' as const,
  name,
  size: bytes.length,
  lastModified: 1,
  mimeType: null,
  file: new File([bytes as Uint8Array<ArrayBuffer>], name),
});

const wavBytes = () => new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat(Array(40).fill(0)));

describe('which AIFF files are asked about', () => {
  it('lists the AIFF files of a drop, judged by their bytes', async () => {
    const real = ref('take.aif', aiffBytes(16));
    const named = ref('actually-a-wav.aif', wavBytes());
    const plain = ref('song.wav', wavBytes());
    const loop = ref('loop.aifc', aiffBytes(16, 'ima4'));
    expect(await lib.aiffNeedingCopy([real, named, plain, loop])).toEqual({ ask: [real], compressed: [loop] });
  });

  it('asks nothing in a browser that plays AIFF itself', async () => {
    nativeAiff = true;
    expect(await lib.aiffNeedingCopy([ref('take.aiff', aiffBytes(16))])).toEqual({ ask: [], compressed: [] });
  });

  it('asks nothing about a file the library already holds', async () => {
    const take = ref('take.aif', aiffBytes(16));
    const aiff = { ...(await lib.aiffNeedingCopy([take])), answer: 'convert' as const };
    await lib.importLocalFiles([take], { aiff });
    expect(await lib.aiffNeedingCopy([ref('take.aif', aiffBytes(16))])).toEqual({ ask: [], compressed: [] });
  });
});

describe('importing AIFF', () => {
  it('keeps a WAV copy after a yes, still known by the original file', async () => {
    const take = ref('take.aif', aiffBytes(16));
    const result = await lib.importLocalFiles([take], { aiff: { ask: [take], compressed: [], answer: 'convert' } });
    expect(result.skipped).toEqual([]);
    const [added] = result.added;
    expect(added.name).toBe('take.aif');
    expect(added.size).toBe(take.size);
    expect(analysis.queued).toEqual([added.id]);
    // The card is in at once; the WAV is made by the copy job, behind it.
    await lib.whenLocalCopiesSettled();
    const entry = lib.readLocalEntryById(added.id)!;
    expect(entry.copied).toBe(true);
    expect(entry.mimeType).toBe('audio/wav');
    const bytes = new Uint8Array(await (await access.readEntryBytes(entry)).arrayBuffer());
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
  });

  it('leaves the files out after a no, and names them', async () => {
    const take = ref('take.aif', aiffBytes(16));
    const song = ref('song.wav', wavBytes());
    const result = await lib.importLocalFiles([take, song], { aiff: { ask: [take], compressed: [], answer: 'skip' } });
    expect(result.added.map((e) => e.name)).toEqual(['song.wav']);
    expect(result.skipped).toEqual([{ name: 'take.aif', reason: 'aiff-declined' }]);
  });

  it('refuses a compressed AIFF-C with its own reason, without asking', async () => {
    const loop = ref('loop.aifc', aiffBytes(16, 'ima4'));
    const result = await lib.importLocalFiles([loop], { aiff: { ask: [], compressed: [loop], answer: null } });
    expect(result.added).toEqual([]);
    expect(result.skipped).toEqual([{ name: 'loop.aifc', reason: 'aiff-compressed' }]);
  });
});
