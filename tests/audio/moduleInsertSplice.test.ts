/**
 * Re-splicing a dimension's module chain rewires only the chain's own edges: a probe hung off a
 * stage's output (a module screen's spectrum) stays connected when the chain around it changes.
 */
import { describe, it, expect, vi } from 'vitest';
import { AudioEngineAdapter } from '../../src/audio/AudioEngineAdapter';

// A stand-in reaching into the adapter's own fields.
type Adapter = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// Plain objects stand in for audio nodes: Tone's helpers go to their own connect / disconnect. The
// context is not running, so a rewire happens at once (the fade is covered in dimensionRouting).
vi.mock('../../src/audio/audioContextBoot', () => ({
  getAudioContext: () => ({ state: 'suspended', currentTime: 0 }),
  getInstalledAudioContextInfo: () => null,
}));

type Edges = Set<unknown>;
const node = (name: string) => {
  const out: Edges = new Set();
  return {
    name, out,
    connect(dst: unknown) { out.add(dst); return dst; },
    disconnect(dst?: unknown) { if (dst === undefined) out.clear(); else out.delete(dst); },
  };
};

describe('setDimensionInserts', () => {
  it('keeps a probe on a kept stage when the chain is re-spliced', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    const tail = node('tail');
    const deck = node('deck');
    adapter._dimensionInserts = new Map();
    adapter._dimensionChains = new Map([['EW::I', { tail, deckChannel: deck }]]);
    const eq = { input: node('eq.in'), output: node('eq.out') };
    const other = { input: node('other.in'), output: node('other.out') };
    const probe = node('probe');

    adapter.setDimensionInserts('EW::I', [eq]);
    eq.output.connect(probe);
    adapter.setDimensionInserts('EW::I', [other, eq]);

    expect(eq.output.out.has(probe)).toBe(true);
    expect([...tail.out]).toEqual([other.input]);
    expect([...other.output.out]).toEqual([eq.input]);
    expect([...eq.output.out]).toEqual([probe, deck]);
  });
});

describe('a dimension stage', () => {
  it('runs its input into the module chain, and straight to the deck channel without one', () => {
    const adapter = Object.create(AudioEngineAdapter.prototype) as Adapter;
    const input = node('input');
    const deck = node('deck');
    input.connect(deck);
    adapter._dimensionInserts = new Map();
    adapter._dimensionChains = new Map([['EW::I', { inputGain: input, tail: input, deckChannel: deck, inserts: [] }]]);
    const chain = { input: node('chain.in'), output: node('chain.out') };

    adapter.setDimensionInserts('EW::I', [chain]);
    expect([...input.out]).toEqual([chain.input]);
    expect([...chain.output.out]).toEqual([deck]);

    adapter.setDimensionInserts('EW::I', []);
    expect([...input.out]).toEqual([deck]);
  });
});
