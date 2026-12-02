// @vitest-environment node
/**
 * A voices model's voices reach the dimensions they are sent to: the note heads play each one as that
 * dimension's Latent loop, unless a Drum Sequencer leads it, the lowest-numbered sender wins a dimension
 * two send to, and the voices stop when the sender stops sending. The player is a stand-in that hands
 * out its sink (the real one decodes in a worker).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '../fakeWorklet';

import type { FaustContext } from '../../../src/audio/modules/engines/faust/faustHost';
import type { ClipProgram } from '../../../src/audio/modules/engines/faust/clipPlayer';
import { LATENT_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/clipPlayer';
import { createNoteHeads } from '../../../src/audio/modules/engines/faust/noteHeads';
import { createModuleRegistry } from '../../../src/audio/modules/registry';
import { TEST_NOTE_MODULES } from '../../../src/audio/modules/devNoteModules';
import drumSequencerModule from '../../../src/audio/modules/midi-effects/drumSequencer/latest';
import latentGeneratorModule from '../../../src/audio/modules/midi-effects/latentGenerator/latest';
import type { LatentSink, SentVoices } from '../../../src/audio/models/latentPlayer';
import noteTest from '../../../src/audio/modules/engines/faust/generated/noteTest.js';
import type { FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';

// The browser compile, replaced: a head with a generator in front gets the test instrument's program.
vi.mock('../../../src/audio/modules/engines/faust/noteHead', () => ({
  compileNoteHead: async () => ({ ...noteTest, processorName: 'composedHead' }) as FaustArtifact,
}));

const sinks = new Map<string, LatentSink>();
vi.mock('../../../src/audio/models/latentPlayer', () => ({
  LatentPlayer: class {
    reading = { state: 'ready', loop: null };
    constructor(sink: LatentSink, _tonality: unknown, readonly dimension: string) { sinks.set(dimension, sink); }
    update() {}
    bind(sink: LatentSink) { sinks.set(this.dimension, sink); }
    setTonality() {}
    clockValues() { return {}; }
    dispose() { sinks.get(this.dimension)?.setSent?.(new Map()); }
  },
}));

type Node = { posted: Array<Record<string, unknown>> };
function fakeContext() {
  const nodes: Node[] = [];
  const context = {
    currentTime: 1,
    audioWorklet: { addModule: async () => {} },
    createAudioWorkletNode: () => {
      const params = new Map<string, { setValueAtTime: () => void }>();
      const node = {
        posted: [] as Array<Record<string, unknown>>,
        parameters: { get: (a: string) => params.get(a) ?? (params.set(a, { setValueAtTime: () => {} }), params.get(a)) },
        port: { postMessage: (m: Record<string, unknown>) => node.posted.push(m), addEventListener: () => {}, removeEventListener: () => {}, start: () => {} },
        connect: () => {}, disconnect: () => {}, addEventListener: () => {},
      };
      nodes.push(node);
      return node as unknown as AudioWorkletNode;
    },
    createGain: () => ({ gain: { setTargetAtTime: () => {} }, connect: () => {}, disconnect: () => {} }) as unknown as GainNode,
  };
  return { context: context as unknown as FaustContext, nodes };
}

const catalog = createModuleRegistry([...TEST_NOTE_MODULES, drumSequencerModule, latentGeneratorModule]);
const synth = (d: string) => ({ slotId: `world.${d}.sound.1`, moduleId: 'test.notes.instrument', params: { polyphony: 8 } });
const latent = (d: string) => ({ slotId: `world.${d}.sound.0`, moduleId: 'ps.latentGenerator', params: {} });
const drums = (d: string) => ({ slotId: `world.${d}.sound.0`, moduleId: 'ps.drumSequencer', params: {} });
const clip = (pitch: number): ClipProgram => ({ notes: [{ id: 'a', pitch, start: 0, length: 1, velocity: 1, chance: 1 }], loopStart: 0, loopLength: 4, looping: true, seed: 0, dimension: '' });
const sent = (entries: Array<[string, number]>): Map<string, SentVoices> => new Map(entries.map(([d, pitch]) => [d, { clip: clip(pitch), drums: false }]));
/** The last Latent loop a dimension's unit was given: its first note's pitch, null for none. */
const lastLatent = (node: Node) => {
  const last = node.posted.filter((m) => m.type === LATENT_MESSAGE_TYPE).at(-1);
  return last ? (last.clip as ClipProgram | null)?.notes[0]?.pitch ?? null : undefined;
};

beforeEach(() => {
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  sinks.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('a voices model sends its voices', () => {
  it('to a dimension no Drum Sequencer or Latent Generator leads, and stops with the sender', async () => {
    const { context, nodes } = fakeContext();
    const heads = createNoteHeads({ context: () => context, resolve: (id) => catalog.get(id), connect: () => {} });
    await heads.sync('I', [latent('I'), synth('I')]);
    await heads.sync('II', [synth('II')]);
    await heads.sync('III', [drums('III'), synth('III')]);
    const [, ii, iii] = nodes;
    sinks.get('I')!.setSent!(sent([['II', 40], ['III', 50]]));
    expect(lastLatent(ii)).toBe(40);
    // A Drum Sequencer owns III's notes: the voice doesn't play there.
    expect(lastLatent(iii)).toBeUndefined();
    sinks.get('I')!.setSent!(new Map());
    expect(lastLatent(ii)).toBeNull();
  });

  it('a dimension that gets its own Latent Space stops playing the voices sent to it', async () => {
    const { context, nodes } = fakeContext();
    const heads = createNoteHeads({ context: () => context, resolve: (id) => catalog.get(id), connect: () => {} });
    await heads.sync('I', [latent('I'), synth('I')]);
    await heads.sync('II', [synth('II')]);
    sinks.get('I')!.setSent!(sent([['II', 40]]));
    expect(lastLatent(nodes[1])).toBe(40);
    await heads.sync('II', [latent('II'), synth('II')]);
    expect(lastLatent(nodes.at(-1)!)).toBeNull();
  });

  it('the lowest-numbered sender wins a dimension two send to, whoever sent last', async () => {
    const { context, nodes } = fakeContext();
    const heads = createNoteHeads({ context: () => context, resolve: (id) => catalog.get(id), connect: () => {} });
    await heads.sync('I', [latent('I'), synth('I')]);
    await heads.sync('II', [latent('II'), synth('II')]);
    await heads.sync('III', [synth('III')]);
    const iii = nodes[2];
    sinks.get('II')!.setSent!(sent([['III', 60]]));
    expect(lastLatent(iii)).toBe(60);
    sinks.get('I')!.setSent!(sent([['III', 40]]));
    expect(lastLatent(iii)).toBe(40);
    sinks.get('II')!.setSent!(sent([['III', 62]]));
    expect(lastLatent(iii)).toBe(40);
  });
});
