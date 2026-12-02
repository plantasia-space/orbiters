/**
 * A compiled note head is kept on the device (Cache Storage): the next load of the same chain takes
 * it from there instead of compiling (and fetching libfaust). Programs from older sources go, only
 * the newest shapes stay, and without storage it compiles as it always did.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const compileVoiceArtifact = vi.fn(async ({ slots }: { slots: { dspFileName: string }[] }) => ({
  processorName: 'p', dspName: 'psNotes', dspMeta: { inputs: 0, outputs: 2 }, paramAddresses: [], wasmBase64: 'AA==', sampleSize: 4,
  cacheKey: slots.map((slot) => slot.dspFileName).join('>'), source: '', compileMs: 1,
}));
vi.mock('../../../src/audio/modules/engines/faust/faustCompiler', () => ({
  COMPILE_OPTIONS: '-I / -ftz 2',
  compileVoiceArtifact: (args: never) => compileVoiceArtifact(args),
}));
/** What the composer would compose now: a test changes it to stand for a new app version. */
const composer = vi.hoisted(() => ({ program: '' }));
vi.mock('entangled-worlds-orbiters-shared/faust', () => ({
  voiceCacheKey: (slots: { dspFileName: string }[]) => slots.map((slot) => slot.dspFileName).join('>'),
  buildVoiceProgram: () => composer.program,
}));

/** Cache Storage as the browser has it, in memory: insertion order kept. */
function fakeCaches() {
  const store = new Map<string, string>();
  const cache = {
    match: async (url: string) => (store.has(url) ? new Response(store.get(url)) : undefined),
    put: async (url: string, response: Response) => { store.delete(url); store.set(url, await response.text()); },
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (request: string | { url: string }) => store.delete(typeof request === 'string' ? request : request.url),
  };
  return { store, caches: { open: async () => cache } };
}

const head = (generator: string) => [
  { dspFileName: generator, notes: { kind: 'generator', lanesPerLane: 1 } },
  { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 8 } },
] as never;
/** A fresh page: the module's in-memory shapes are gone, the device's store is not. */
const freshLoad = async () => {
  vi.resetModules();
  return (await import('../../../src/audio/modules/engines/faust/noteHead')).compileNoteHead;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('note heads kept on the device', () => {
  let device: ReturnType<typeof fakeCaches>;
  beforeEach(() => {
    compileVoiceArtifact.mockClear();
    composer.program = '';
    device = fakeCaches();
    vi.stubGlobal('caches', device.caches);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('compiles a chain once, and the next load takes it from the device', async () => {
    const first = await (await freshLoad())(head('arpeggiator.dsp'));
    await settle();
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(1);
    const again = await (await freshLoad())(head('arpeggiator.dsp'));
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(1);
    expect(again).toEqual(first);
  });

  it('keeps the eight shapes used last, older app versions\' among them until they age out', async () => {
    device.store.set('https://localhost/__note-heads/oldstamp/x', '{}');
    const compile = await freshLoad();
    await compile(head('gen0.dsp'));
    await settle();
    expect([...device.store.keys()].some((url) => url.includes('/oldstamp/'))).toBe(true);
    for (let i = 1; i < 10; i += 1) {
      await compile(head(`gen${i}.dsp`));
      await settle();
      // gen0 is opened again on every load: used, so it stays.
      await (await freshLoad())(head('gen0.dsp'));
      await settle();
    }
    const urls = [...device.store.keys()];
    expect(urls).toHaveLength(8);
    expect(urls.some((url) => url.includes('/oldstamp/'))).toBe(false);
    expect(urls.some((url) => url.includes(encodeURIComponent('gen0.dsp')))).toBe(true);
    expect(urls.some((url) => url.includes(encodeURIComponent('gen1.dsp')))).toBe(false);
  });

  it('never plays a kept program the composer would no longer build: it compiles anew', async () => {
    await (await freshLoad())(head('arpeggiator.dsp'));
    await settle();
    composer.program = 'process = something else;';
    await (await freshLoad())(head('arpeggiator.dsp'));
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(2);
  });

  it('forgets a head that did not build, so the next load compiles it', async () => {
    vi.resetModules();
    const module = await import('../../../src/audio/modules/engines/faust/noteHead');
    await module.compileNoteHead(head('arpeggiator.dsp'));
    await settle();
    await module.forgetNoteHead(head('arpeggiator.dsp'));
    await module.compileNoteHead(head('arpeggiator.dsp'));
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(2);
  });

  it('compiles as before without storage', async () => {
    vi.stubGlobal('caches', undefined);
    await (await freshLoad())(head('arpeggiator.dsp'));
    await (await freshLoad())(head('arpeggiator.dsp'));
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(2);
  });

  it('says when it really compiles: not for a program taken from the device, and to a second ask that joins', async () => {
    const compileNoteHead = await freshLoad();
    // The compile stays open until the second ask has joined it.
    let finish = () => {};
    const open = new Promise<void>((resolve) => { finish = resolve; });
    compileVoiceArtifact.mockImplementationOnce(async (args) => { await open; return compileVoiceArtifact.getMockImplementation()!(args); });
    const first = vi.fn();
    const joined = vi.fn();
    const both = [compileNoteHead(head('arpeggiator.dsp'), first)];
    await settle();
    both.push(compileNoteHead(head('arpeggiator.dsp'), joined));
    finish();
    await Promise.all(both);
    await settle();
    expect(first).toHaveBeenCalledTimes(1);
    expect(joined).toHaveBeenCalledTimes(1);
    const kept = vi.fn();
    await (await freshLoad())(head('arpeggiator.dsp'), kept);
    expect(kept).not.toHaveBeenCalled();
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(1);
  });

  it('tells an ask that joins while the device is still being looked at', async () => {
    const compileNoteHead = await freshLoad();
    const first = vi.fn();
    const joined = vi.fn();
    // No settle between the two: the second joins before the store lookup has missed.
    await Promise.all([compileNoteHead(head('chord.dsp'), first), compileNoteHead(head('chord.dsp'), joined)]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(joined).toHaveBeenCalledTimes(1);
    expect(compileVoiceArtifact).toHaveBeenCalledTimes(1);
  });
});
