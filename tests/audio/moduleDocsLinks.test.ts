/**
 * Every module's Docs link points at a real module, in the category its kind is documented under.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../src/audio/modules/catalog';
import { MODULE_DOCS, moduleDocsUrl } from '../../src/audio/modules/docsLinks';

describe('module docs links', () => {
  it('maps only modules the catalog offers', () => {
    for (const id of Object.keys(MODULE_DOCS)) expect(MODULE_CATALOG.get(id), id).not.toBeNull();
  });

  it('files each module under its kind', () => {
    const urls = Object.fromEntries(Object.keys(MODULE_DOCS).map((id) => [id, moduleDocsUrl(id, MODULE_CATALOG.get(id)?.kind, 'en')]));
    expect(urls).toEqual({
      'ps.trackPlayer': 'https://docs.plantasia.space/en/docs/orbiters/instruments/audio-player',
      'ps.sampler': 'https://docs.plantasia.space/en/docs/orbiters/instruments/sampler',
      'ps.hybridDrumSynth': 'https://docs.plantasia.space/en/docs/orbiters/instruments/hybrid-drum-synth',
      'ps.analogDrumSynth': 'https://docs.plantasia.space/en/docs/orbiters/instruments/analog-drum-synth',
      'ps.reverb': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/reverb',
      'ps.oneReverb': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/reverb#one-reverb',
      'ps.delay': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/delay',
      'ps.oneEcho': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/delay#one-echo',
      'ps.flanger': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/flanger',
      'ps.oneFlanger': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/flanger#one-flanger',
      'ps.phaser': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/phaser',
      'ps.onePhaser': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/phaser#one-phaser',
      'ps.frequencyShifter': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/frequency-shifter',
      'ps.chorus': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/chorus',
      'ps.oneChorus': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/chorus#one-chorus',
      'ps.pitchShifter': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/pitch-shifter',
      'ps.pitchedPercussion': 'https://docs.plantasia.space/en/docs/orbiters/instruments/pitched-percussion',
      'ps.autoPanner': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/auto-panner',
      'ps.axisNotes': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/axis-notes',
      'ps.oneAutoPanner': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/auto-panner#one-auto-panner',
      'ps.tremolo': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/tremolo',
      'ps.stereoWidener': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/stereo-widener',
      'ps.utility': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/utility',
      'ps.channel': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/channel',
      'ps.waveshaper': 'https://docs.plantasia.space/en/docs/orbiters/audio-effects/waveshaper',
      'ps.drumSequencer': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/drum-sequencer',
      'ps.noteEcho': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/note-echo',
      'ps.chord': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/chord',
      'ps.noteLength': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/note-length',
      'ps.velocity': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/velocity',
      'ps.midiMonitor': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/midi-monitor',
      'ps.random': 'https://docs.plantasia.space/en/docs/orbiters/midi-effects/random',
    });
  });

  it('opens the Spanish docs for a Spanish reader, English otherwise', () => {
    expect(moduleDocsUrl('ps.delay', 'effect', 'es-ES')).toBe('https://docs.plantasia.space/es/docs/orbiters/audio-effects/delay');
    expect(moduleDocsUrl('ps.delay', 'effect', 'fr')).toBe('https://docs.plantasia.space/en/docs/orbiters/audio-effects/delay');
    expect(moduleDocsUrl('ps.delay', 'effect', null)).toBe('https://docs.plantasia.space/en/docs/orbiters/audio-effects/delay');
  });

  it('gives no link to a module without a page yet', () => {
    expect(moduleDocsUrl('ps.bitcrusher', 'effect', 'en')).toBeNull();
    expect(moduleDocsUrl('ps.delay', undefined, 'en')).toBeNull();
  });
});
