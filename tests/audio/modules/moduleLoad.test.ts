import { describe, it, expect } from 'vitest';

import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { orbiterLoad, slotWeight, weighedModules, type RackLike } from '../../../src/audio/modules/moduleLoad';
import { LOAD_FULL, loadStep } from '../../../src/audio/modules/loadSteps';
import type { RackSlot } from '../../../src/rack/types';

const slot = (moduleId: string, params: RackSlot['params'] = {}, slotId = moduleId): RackSlot => ({ slotId, moduleId, moduleVersion: null, params });
const rack = (...sound: RackSlot[]): RackLike => ({
  bodies: { world: { dimensions: [{ enabled: true, sound: { rack: sound } }] } },
});

describe('module load', () => {
  it('weighs every module of the catalog, and nothing that is not one', () => {
    const catalog = MODULE_CATALOG.list({ includeDeprecated: true }).map((definition) => definition.id).sort();
    expect([...weighedModules()].sort()).toEqual(catalog);
  });

  it('is one for Filters, the yardstick', () => {
    expect(slotWeight(slot('ps.filters'))).toBe(1);
  });

  it('weighs an instrument by its Voices setting, not by the notes held', () => {
    const few = slotWeight(slot('ps.subtractive', { polyphony: 2 }));
    const many = slotWeight(slot('ps.subtractive', { polyphony: 8 }));
    expect(many).toBeGreaterThan(few);
    expect(many - few).toBeCloseTo(6 * 2, 5);
  });

  it('weighs an instrument by the voices it runs: a Chord in front triples them', () => {
    const plain = orbiterLoad(rack(slot('ps.stepSequencer'), slot('ps.pitchedPercussion', { polyphony: 5 })));
    const chord = orbiterLoad(rack(slot('ps.stepSequencer'), slot('ps.chord'), slot('ps.pitchedPercussion', { polyphony: 5 })));
    const weightOf = (load: typeof plain) => load.parts.find((part) => part.moduleId === 'ps.pitchedPercussion')!.weight;
    expect(weightOf(plain)).toBeCloseTo(3.8 + 5 * 4.1, 5);
    expect(weightOf(chord)).toBeCloseTo(3.8 + 15 * 4.1, 5);
    // The Chord puts out three lanes for each going in; the Step Sequencer in front of it sees five.
    expect(chord.parts.find((part) => part.moduleId === 'ps.chord')!.weight).toBeCloseTo(15 * 0.6, 5);
    expect(chord.parts.find((part) => part.moduleId === 'ps.stepSequencer')!.weight).toBeCloseTo(5 * 0.7, 5);
  });

  it('weighs each unison copy past the first, a voice each', () => {
    const off = slotWeight(slot('ps.wavetable', { polyphony: 4 }));
    const four = slotWeight(slot('ps.wavetable', { polyphony: 4, unison: 4 }));
    expect(four - off).toBeCloseTo(4 * 3 * 0.6, 5);
    // The Analog's Unison is a choice; its program constant carries the sets.
    const analogOff = slotWeight(slot('ps.analog', { polyphony: 4 }));
    const analogFour = slotWeight(slot('ps.analog', { polyphony: 4, unison: '4' }));
    expect(analogFour - analogOff).toBeCloseTo(4 * 3 * 0.7, 5);
  });

  it('weighs only the options an instrument is built with', () => {
    const plain = slotWeight(slot('ps.analog', { polyphony: 4 }));
    // Sync, and Amp 1 looping AD-R: what each adds to a voice, four voices.
    expect(slotWeight(slot('ps.analog', { polyphony: 4, o2Mode: 'sync', loop: 'adr' })) - plain).toBeCloseTo(4 * (0.75 + 0.15), 5);
    // An option at its default adds nothing; the Wavetable's effects all weigh the same.
    expect(slotWeight(slot('ps.analog', { polyphony: 4, o2Mode: 'free', f1Type: 'lp' }))).toBe(plain);
    expect(slotWeight(slot('ps.wavetable', { polyphony: 4, fx1: 'fold' }))).toBe(slotWeight(slot('ps.wavetable', { polyphony: 4 })));
    // An oscillator's option is paid by every unison copy: Sync at Unison 4 is four times Sync.
    const stack = slotWeight(slot('ps.analog', { polyphony: 4, unison: '4' }));
    expect(slotWeight(slot('ps.analog', { polyphony: 4, unison: '4', o2Mode: 'sync' })) - stack).toBeCloseTo(4 * 4 * 0.75, 5);
  });

  it('counts a bypassed module in full', () => {
    const on = orbiterLoad(rack(slot('ps.reverb')));
    const off = orbiterLoad(rack(slot('ps.reverb', { bypass: 1 })));
    expect(off.total).toBe(on.total);
  });

  it('leaves out a disabled dimension and sums the enabled ones', () => {
    const both: RackLike = {
      bodies: {
        world: { dimensions: [
          { enabled: true, sound: { rack: [slot('ps.filters')] } },
          { enabled: false, sound: { rack: [slot('ps.multimodeFilter')] } },
        ] },
      },
    };
    const load = orbiterLoad(both);
    expect(load.parts.map((part) => part.moduleId)).toEqual(['ps.filters']);
  });

  it('reads an empty Orbiter as light, from its floor alone', () => {
    const load = orbiterLoad(null);
    expect(load.step).toBe('light');
    expect(load.parts).toEqual([]);
  });

  it('puts the steps where the design says', () => {
    expect(loadStep(0)).toBe('light');
    expect(loadStep(29.9)).toBe('light');
    expect(loadStep(30)).toBe('medium');
    expect(loadStep(65)).toBe('heavy');
    expect(loadStep(LOAD_FULL)).toBe('tooHeavy');
  });

  it('lists the heaviest module first and counts repeats', () => {
    const load = orbiterLoad(rack(slot('ps.filters', {}, 'a'), slot('ps.multimodeFilter'), slot('ps.filters', {}, 'b')));
    expect(load.parts[0].moduleId).toBe('ps.multimodeFilter');
    expect(load.parts.find((part) => part.moduleId === 'ps.filters')).toMatchObject({ count: 2, weight: 2 });
  });
});
