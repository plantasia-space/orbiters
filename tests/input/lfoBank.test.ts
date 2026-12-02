// @vitest-environment jsdom
/**
 * The voice's LFO bank: nine LFOs at the Orbiter level, each World axis the direct mapping of its own
 * (no input), each axis's output switched on and off on its own, an LFO running while at least one
 * output reading it is on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let deck: unknown = null;
vi.mock('../../src/voice/Deck', () => ({ deckFor: () => deck }));

import { ParameterManager } from '../../src/core/ParameterManager';
import { OrbitersEditMode } from '../../src/orbiter/edit/OrbitersEditMode';
import { LfoBank, type LfoBankEdit } from '../../src/input/lfoBank';
import { DEFAULT_LFO_DEFINITION } from '../../src/rack';

const DIMS = ['EW::I', 'EW::II', 'EW::III'];
const TICK = 33;

function voice() {
  const pm = new ParameterManager();
  const bus = new EventTarget();
  // The bank subscribes before the parameters exist, as a voice's does.
  const bank = new LfoBank(pm as never, { eventBus: bus });
  new OrbitersEditMode({ worldManager: {} as never, parameterManager: pm as never }).registerParameters();
  const write = (name: string, dim: string, value: number) => pm.setDimensionValue(name, dim, value, 'hand', 1, { updateIntent: 'commit' });
  return { pm, bank, bus, write, axis: (axis: string, dim: string) => pm.getDimensionValue(axis, dim) as number };
}

beforeEach(() => {
  deck = null;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  // The hidden-tab timer is the loop here: deterministic ticks.
  vi.stubGlobal('requestAnimationFrame', undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the LFO bank', () => {
  it('starts with each World axis on its own LFO (it has no input), every output off, nothing running', () => {
    const { pm, bank } = voice();
    expect(DIMS.map((dim) => ['x', 'y', 'z'].map((axis) => bank.lfoOf(axis as never, dim)))).toEqual([
      ['1x', '1y', '1z'], ['2x', '2y', '2z'], ['3x', '3y', '3z'],
    ]);
    expect(pm.getParameter('y-lfo-input')).toBeFalsy();
    expect(bank.isOn('x', 'EW::I')).toBe(false);
    expect(bank.definition('2y')).toMatchObject({ rateIn: 'minimumCosmicLfo', hz: 0.01, shape: 0, depth: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('with nothing changed, an axis on its own LFO moves as the Cosmic LFO did: its Offset, swung by a sine at full depth', () => {
    const { bank, write, axis } = voice();
    write('x-lfo-rate-in', 'EW::I', 0); // Hz
    write('x-lfo-hz', 'EW::I', 1);
    write('x-lfo-on', 'EW::I', 1);
    expect(bank.running('1x')).toBe(true);
    vi.advanceTimersByTime(TICK * 8);
    expect(axis('x', 'EW::I')).toBeCloseTo(180 * Math.sin(2 * Math.PI * 0.264), 1);
    // The Offset moves the middle it swings around, clipped at the axis's ends.
    write('x-lfo-offset', 'EW::I', 90);
    vi.advanceTimersByTime(TICK);
    expect(axis('x', 'EW::I')).toBeCloseTo(Math.min(180, 90 + 180 * Math.sin(2 * Math.PI * 0.297)), 1);
  });

  it('runs an LFO while at least one output reading it is on, and stops the loop when none is', () => {
    const { bank, write } = voice();
    write('x-lfo-on', 'EW::I', 1);
    write('y-lfo-on', 'EW::I', 1);
    expect(bank.running('1x') && bank.running('1y')).toBe(true);
    write('x-lfo-on', 'EW::I', 0);
    expect(bank.running('1x')).toBe(false);
    expect(bank.running('1y')).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    write('y-lfo-on', 'EW::I', 0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('derives the rate from its rate in: Hz, Beats at the tempo, a body of the World, a body it lacks on Hz', () => {
    const { bank, write } = voice();
    bank.setWorld({ frequencySources: { minimumCosmicLfo: 0.25, mass: 3 } });
    expect(bank.rateHz('1x')).toBe(0.25);
    write('x-lfo-octave', 'EW::I', 2);
    expect(bank.rateHz('1x')).toBe(1);
    write('x-lfo-rate-in', 'EW::I', 4); // frequencyCpd: this World has none
    expect(bank.rateHz('1x')).toBe(0.01);
    expect(bank.rateIns()).toEqual(['minimumCosmicLfo', 'mass', 'hz', 'beats']);
    deck = { tempo: 120, meter: '4/4' };
    write('x-lfo-rate-in', 'EW::I', 1); // Beats, 1/4 by default: one cycle a beat
    expect(bank.rateHz('1x')).toBe(2);
  });

  it('lands on the room\'s seconds in a room, so every peer computes the same values', () => {
    const { write, axis } = voice();
    deck = { syncEnabled: false, getSharedClockState: () => ({ joined: true, sessionSec: 1000.25 }) };
    write('z-lfo-rate-in', 'EW::III', 0);
    write('z-lfo-hz', 'EW::III', 1);
    write('z-lfo-on', 'EW::III', 1);
    // The first tick lands on the room's phase (a quarter cycle in): the top of the sine.
    expect(axis('z', 'EW::III')).toBeCloseTo(180, 3);
  });

  it('alone, lands on the modules\' seconds at the transport\'s Play and seek, and is pulled between them', () => {
    const { bank, write, axis } = voice();
    let seconds = 0.25;
    let landings = 1;
    bank.setAudio({ setLfoBank() {}, lfoSeconds: () => seconds, lfoLandings: () => landings, setLfoDimensions() {} });
    write('x-lfo-rate-in', 'EW::I', 0);
    write('x-lfo-hz', 'EW::I', 1);
    write('x-lfo-on', 'EW::I', 1);
    // The first tick on the modules' seconds lands there: a quarter cycle in, the top of the sine.
    expect(axis('x', 'EW::I')).toBeCloseTo(180, 3);
    // Running on, the seconds follow the time passed: pulled, no land.
    for (let i = 0; i < 4; i += 1) { seconds += TICK / 1000; vi.advanceTimersByTime(TICK); }
    expect(axis('x', 'EW::I')).toBeCloseTo(180 * Math.sin(2 * Math.PI * (0.25 + 4 * TICK / 1000)), 1);
    // A seek: the seconds step to 10.75 at once, and the axis is there on that tick (as the DSP).
    seconds = 10.75;
    landings += 1;
    vi.advanceTimersByTime(TICK);
    expect(axis('x', 'EW::I')).toBeCloseTo(-180, 3);
    // Play again from the start: the seconds start over, the axis lands at the cycle's start.
    seconds = 0;
    landings += 1;
    vi.advanceTimersByTime(TICK);
    expect(axis('x', 'EW::I')).toBeCloseTo(0, 3);
    // A big audio callback (a Bluetooth output): the seconds read 0.2 s on in one tick, no landing.
    // Pulled, not landed: the axis moves at most 1.5× a tick's worth of phase.
    const before = axis('x', 'EW::I');
    seconds += 0.2;
    vi.advanceTimersByTime(TICK);
    const moved = Math.asin(Math.max(-1, Math.min(1, axis('x', 'EW::I') / 180))) - Math.asin(before / 180);
    expect(Math.abs(moved)).toBeLessThan(2 * Math.PI * 1.5 * (TICK / 1000) + 1e-3);
  });

  it('loads the rack into the parameters, and tells a hand\'s commit apart from the load', async () => {
    const { pm, bank, write } = voice();
    const edits: LfoBankEdit[] = [];
    bank.subscribeEdits((edit) => edits.push(edit));
    bank.load({
      lfos: { ...Object.fromEntries(['1x', '1y', '1z', '2x', '2y', '2z', '3x', '3y', '3z'].map((id) => [id, { ...DEFAULT_LFO_DEFINITION }])), '3z': { ...DEFAULT_LFO_DEFINITION, rateIn: 'beats', beats: '1/8D', shape: 0.6 } } as never,
      axes: { 'EW::II': { x: { offset: 0.75 }, y: { offset: 0.5 }, z: { offset: 0.5 } } } as never,
    });
    expect(pm.getDimensionValue('z-lfo-shape', 'EW::III')).toBe(0.6);
    expect(pm.getDimensionValue('z-lfo-beats', 'EW::III')).toBe(7);
    expect(pm.getDimensionValue('x-lfo-offset', 'EW::II')).toBe(90);
    expect(edits).toEqual([]);

    write('z-lfo-depth', 'EW::III', 0.5);
    write('x-lfo-offset', 'EW::I', -90);
    write('x-lfo-on', 'EW::I', 1); // play, never kept
    expect(edits).toEqual([]); // handed on after the tick
    await Promise.resolve();
    expect(edits).toEqual([
      { kind: 'lfo', id: '3z', definition: { ...DEFAULT_LFO_DEFINITION, rateIn: 'beats', beats: '1/8D', shape: 0.6, depth: 0.5 } },
      { kind: 'axis', dimensionId: 'EW::I', axis: 'x', connection: { offset: 0.25 } },
    ]);
    // A live move (a knob turning) is not yet an edit.
    pm.setDimensionValue('z-lfo-shape', 'EW::III', 0.3, 'hand', 100, { updateIntent: 'live' });
    await Promise.resolve();
    vi.advanceTimersByTime(1000);
    expect(edits).toHaveLength(2);
  });

  it('hands one gesture on as one edit: picking Hz writes the Hz and the rate in, one edit with both', async () => {
    const { bank } = voice();
    const edits: LfoBankEdit[] = [];
    bank.subscribeEdits((edit) => edits.push(edit));
    bank.setRateIn('2y', 'hz');
    bank.setRateIn('1x', 'beats');
    await Promise.resolve();
    expect(edits).toEqual([
      { kind: 'lfo', id: '2y', definition: { ...DEFAULT_LFO_DEFINITION, rateIn: 'hz', hz: 0.01 } },
      { kind: 'lfo', id: '1x', definition: { ...DEFAULT_LFO_DEFINITION, rateIn: 'beats' } },
    ]);
  });

  it('a MIDI sweep (live writes at MIDI\'s priority) is an edit once it settles, one for the sweep', async () => {
    const { pm, bank } = voice();
    const edits: LfoBankEdit[] = [];
    bank.subscribeEdits((edit) => edits.push(edit));
    const midi = {};
    for (const shape of [0.1, 0.2, 0.3]) {
      pm.setDimensionValue('y-lfo-shape', 'EW::II', shape, midi, 1);
      vi.advanceTimersByTime(60);
    }
    expect(edits).toEqual([]);
    vi.advanceTimersByTime(250);
    await Promise.resolve();
    expect(edits).toEqual([{ kind: 'lfo', id: '2y', definition: { ...DEFAULT_LFO_DEFINITION, shape: 0.3 } }]);
  });

  it('kicks an LFO from its own rate: an octave on Hz, the body\'s octave on a body, nothing on Beats', () => {
    const { pm, bank, write } = voice();
    bank.setWorld({ frequencySources: { mass: 0.5 } });
    write('x-lfo-rate-in', 'EW::I', 0);
    write('x-lfo-hz', 'EW::I', 1);
    vi.advanceTimersByTime(100); // past the hand's write, which an instant later would keep
    bank.kick('1x', 1);
    expect(pm.getDimensionValue('x-lfo-hz', 'EW::I')).toBe(2);
    bank.setRateIn('2y', 'mass');
    bank.kick('2y', -1);
    expect(pm.getDimensionValue('y-lfo-octave', 'EW::II')).toBe(-1);
    bank.setRateIn('3z', 'beats');
    bank.kick('3z', 1);
    expect(bank.definition('3z')).toMatchObject({ rateIn: 'beats', hz: 0.01, octave: 0 });
  });

  it('draws a random shape from the room\'s seed, as a module\'s syn.lfo does', async () => {
    const { joinNotesRoom } = await import('../../src/audio/notes/notesRoom');
    // The same LFO, the same ticks: alone (room 0) and in a room, only the seed differs.
    const run = () => {
      const { write, axis, bank } = voice();
      write('x-lfo-rate-in', 'EW::I', 0);
      write('x-lfo-hz', 'EW::I', 5);
      write('x-lfo-shape', 'EW::I', 1); // random
      write('x-lfo-on', 'EW::I', 1);
      const seen: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        vi.advanceTimersByTime(TICK * 2);
        seen.push(axis('x', 'EW::I'));
      }
      bank.dispose();
      return seen;
    };
    const alone = run();
    const leave = joinNotesRoom('room-a');
    try {
      expect(run()).not.toEqual(alone);
    } finally {
      leave();
    }
    expect(run()).toEqual(alone);
  });

  it('keeps a bank loaded before its parameters exist, and writes it once they are registered', () => {
    const pm = new ParameterManager();
    const bank = new LfoBank(pm as never, { eventBus: new EventTarget() });
    bank.load({ lfos: Object.fromEntries(['1x', '1y', '1z', '2x', '2y', '2z', '3x', '3y', '3z'].map((id) => [id, { ...DEFAULT_LFO_DEFINITION, hz: 2 }])) as never, axes: {} });
    const edit = new OrbitersEditMode({ worldManager: {} as never, parameterManager: pm as never });
    edit.registerParameters();
    expect(pm.getDimensionValue('x-lfo-hz', 'EW::I')).toBe(0.01);
    bank.registered();
    expect(pm.getDimensionValue('x-lfo-hz', 'EW::I')).toBe(2);
    expect(bank.definition('3z').hz).toBe(2);
  });

  it('tells its readers when anything they show changes', () => {
    const { bank, bus, write } = voice();
    const heard = vi.fn();
    bus.addEventListener('orbiters:lfo-changed', heard);
    write('x-lfo-on', 'EW::I', 1);
    bank.setWorld({ frequencySources: { mass: 1 } });
    bank.setWorld({ frequencySources: { mass: 1 } }); // the same World again: nothing new
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('only the dimensions that exist: the units hear the count, and an axis keeps reading its own LFO', () => {
    const { bank, write } = voice();
    const heard: number[] = [];
    bank.setAudio({ setLfoBank() {}, lfoSeconds: () => null, lfoLandings: () => 0, setLfoDimensions: (n) => { heard.push(n); } });
    write('x-lfo-on', 'EW::I', 1);
    bank.setDimensions(1);
    expect(heard).toEqual([3, 1]);
    expect(bank.dimensions()).toBe(1);
    expect(bank.lfoOf('x', 'EW::I')).toBe('1x');
    expect(bank.running('1x')).toBe(true);
  });

  it('an axis of a dimension that doesn\'t exist moves nothing', () => {
    const { bank, write } = voice();
    write('z-lfo-on', 'EW::III', 1);
    expect(bank.running('3z')).toBe(true);
    bank.setDimensions(2);
    expect(bank.running('3z')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    bank.setDimensions(null);
    expect(bank.running('3z')).toBe(true);
  });

  it('a Moon of three on a World of one offers 3cZ, but the World\'s axis in its dimension III moves nothing', () => {
    const { bank, write } = voice();
    write('z-lfo-on', 'EW::III', 1);
    bank.setDimensions(3, 1);
    expect(bank.dimensions()).toBe(3);
    expect(bank.running('3z')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    bank.setDimensions(3, 3);
    expect(bank.running('3z')).toBe(true);
  });
});

