// @vitest-environment node
/**
 * The instrument's surface follows the focused dimension's chain: none without an instrument, the
 * waveform for a track instrument, Keys for a `notes` one, a step sequencer's editor when one leads. `plays` is an instrument's word only.
 */
import { describe, expect, it } from 'vitest';
import { surfaceFor, surfacesFor, surfaceOverride, type ManifestLookup } from '../../../src/ui/react/regions/instrumentSurface';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';

const manifests: Record<string, ReturnType<ManifestLookup>> = {
  track: { kind: 'instrument', groups: [] },
  synth: { kind: 'instrument', plays: 'notes', groups: [] },
  crush: { kind: 'effect', groups: [] },
};
const lookup: ManifestLookup = (id) => manifests[id];
const slot = (moduleId: string) => ({ slotId: moduleId, moduleId });

describe('surfacesFor', () => {
  const real = (id: string) => MODULE_CATALOG.get(id)?.manifest;
  const kinds = (ids: string[]) => surfacesFor(ids.map(slot), real).map((tab) => `${tab.kind}${tab.slotId ? `:${tab.slotId}` : ''}`);

  it('leads with the piano roll and Keys, then every module surface loaded, in chain order', () => {
    expect(kinds(['ps.arpeggiator', 'ps.subtractive'])).toEqual(['pianoRoll', 'keys', 'arpeggio:ps.arpeggiator']);
    expect(kinds(['ps.stepSequencer', 'ps.scale', 'ps.subtractive'])).toEqual(['pianoRoll', 'keys', 'steps:ps.stepSequencer']);
  });

  it('offers nothing without an instrument: no chain, effects only, or a generator alone', () => {
    expect(surfacesFor(undefined, real)).toEqual([]);
    expect(kinds(['ps.scale', 'ps.pitch'])).toEqual([]);
    expect(kinds(['ps.arpeggiator'])).toEqual([]);
    expect(kinds(['ps.stepSequencer'])).toEqual([]);
  });

  it('keeps Latent Space\'s surface alone: its voices can play in other dimensions', () => {
    expect(kinds(['ps.latentGenerator'])).toEqual(['latent:ps.latentGenerator']);
  });

  it('follows the instrument: the piano roll for notes, the waveform for a track, a module surface beside', () => {
    expect(kinds(['ps.subtractive'])).toEqual(['pianoRoll', 'keys']);
    expect(kinds(['ps.trackPlayer'])).toEqual(['waveform']);
    expect(kinds(['ps.arpeggiator', 'ps.trackPlayer'])).toEqual(['arpeggio:ps.arpeggiator']);
  });

  it('takes a surface from any module that names one, not only a generator', () => {
    const own: ManifestLookup = (id) => (id === 'drums'
      ? { kind: 'instrument', plays: 'notes', groups: [{ id: 'pattern', surface: 'steps' }] }
      : manifests[id]) as ReturnType<ManifestLookup>;
    expect(surfacesFor([slot('drums')], own).map((tab) => tab.kind)).toEqual(['pianoRoll', 'keys', 'steps']);
  });

  it('gives a module that plays a sample instrument (the Sampler) its instrument list, in chain order', () => {
    expect(kinds(['ps.sampler'])).toEqual(['pianoRoll', 'keys', 'sampleInstrument:ps.sampler']);
    expect(kinds(['ps.arpeggiator', 'ps.sampler'])).toEqual(['pianoRoll', 'keys', 'arpeggio:ps.arpeggiator', 'sampleInstrument:ps.sampler']);
  });
});

describe('surfaceFor', () => {
  it('shows the piano roll for a notes instrument, whatever follows it', () => {
    expect(surfaceFor([slot('synth'), slot('crush')], lookup)).toBe('pianoRoll');
  });

  it('keeps the waveform for a track instrument (plays missing means track)', () => {
    expect(surfaceFor([slot('track'), slot('crush')], lookup)).toBe('waveform');
  });

  it('has none with no chain, no instrument or an unknown module', () => {
    expect(surfaceFor(undefined, lookup)).toBeNull();
    expect(surfaceFor([slot('crush')], lookup)).toBeNull();
    expect(surfaceFor([slot('gone')], lookup)).toBeNull();
  });

  it('gives a step sequencer leading the chain its editor, after the piano roll', () => {
    const real = (id: string) => MODULE_CATALOG.get(id)?.manifest;
    expect(surfacesFor([slot('ps.stepSequencer'), slot('ps.scale'), slot('ps.subtractive')], real).map((t) => t.kind)).toEqual(['pianoRoll', 'keys', 'steps']);
    expect(surfaceFor([slot('ps.scale'), slot('ps.pitch')], real)).toBeNull();
  });

  it('reads the real catalog: the Audio player and Granular keep the waveform', () => {
    const real = (id: string) => MODULE_CATALOG.get(id)?.manifest;
    expect(surfaceFor([slot('ps.trackPlayer')], real)).toBe('waveform');
    expect(surfaceFor([slot('ps.granular')], real)).toBe('waveform');
  });
});

describe('surfaceOverride', () => {
  it('takes ?surface=keys, waveform or steps, and nothing else', () => {
    expect(surfaceOverride('?surface=keys')).toBe('keys');
    expect(surfaceOverride('?surface=pianoRoll')).toBe('pianoRoll');
    expect(surfaceOverride('?mode=edit&surface=waveform')).toBe('waveform');
    expect(surfaceOverride('?surface=steps')).toBe('steps');
    expect(surfaceOverride('?surface=piano')).toBeNull();
    expect(surfaceOverride('')).toBeNull();
  });
});
