// @vitest-environment node
/**
 * The step sequencer's 16 patterns: the set stored on the slot, Store and the switch between it and
 * the slot's values, the launch grid with Shift, the launcher that makes a waiting switch (two peers,
 * one hearing it late), the write scheduled on a beat, and what a preset and a saved rack carry.
 */
import { describe, it, expect, vi } from 'vitest';

import {
  PATTERN_AT_PARAM, PATTERN_COUNT, PATTERN_KEYS, PATTERN_NEXT_PARAM, PATTERN_PARAM, STEP_SEQUENCER_ID, isStepPatterns, normalizeStepPatterns,
  patternAt, patternEdited, patternKey, patternName, patternValues, patternsOf, playingPattern, queuedPattern, renamePattern, replacePattern,
  restingStepParams, storePattern, storedValues, switchPattern, type StepPatterns,
} from '../../../../src/rack/stepPatterns';
import { normalizeRack, restingRack } from '../../../../src/rack';
import { makeRack } from '../../../rack/fixtures';
import { applyModulePreset, createModulePreset, createRackPreset, parsePreset } from '../../../../src/presets/preset';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { launchPlan, launchWords } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/launch';
import { patternsView, pickPattern } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/patternsView';
import { createPatternLauncher, type LauncherSlot } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/patternLauncher';
import { applyEuclid, euclidRow, euclidShape, euclidValues } from '../../../../src/audio/modules/midi-effects/stepSequencer/v1/steps';
import { LEAD_FRAMES, createTimedWrites, frameOfBeat, type TimedParam } from '../../../../src/audio/modules/engines/faust/timedWrites';
import type { TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import type { ParamValues, RackSlot } from '../../../../src/rack/types';

/** A pattern as it plays: a climbing line over `length` steps. */
const line = (length: number, from = 0): ParamValues => ({
  length,
  ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => [[patternKey('on', i), i < length ? 1 : 0], [patternKey('note', i), (from + i) % 25]]).flat()),
});

describe('step patterns: the set on the slot', () => {
  it('holds 198 values a pattern: the 192 step values, the loop and the four lane lengths', () => {
    expect(PATTERN_KEYS).toHaveLength(198);
    expect(PATTERN_KEYS.slice(-6).map((k) => k.key)).toEqual(['start', 'length', 'octLength', 'lenLength', 'velLength', 'chanceLength']);
    // Rate, Gate, Swing, Direction, Octave, the tonality and Euclid are the module's: no pattern holds them.
    for (const key of ['rate', 'gate', 'swing', 'direction', 'octaveShift', 'root', 'scale', 'euclid', 'euclidHits', 'euclidRotate']) {
      expect(PATTERN_KEYS.some((k) => k.key === key)).toBe(false);
    }
  });

  it('with no set yet, is one pattern: pattern 1, stored as it plays, and fifteen empty', () => {
    const params = line(8);
    const set = patternsOf(null, params);
    expect(set.patterns).toHaveLength(1);
    expect(storedValues(patternAt(set, 1))).toEqual(patternValues(params));
    expect(patternAt(set, 2)).toBeNull();
    expect(patternEdited(null, params)).toBe(false);
    expect(playingPattern(params)).toBe(1);
    expect(queuedPattern(params)).toBeNull();
  });

  it('normalizes: at most 16, values in range and sparse, names trimmed to 12 characters, idempotent', () => {
    const raw = {
      v: 1,
      patterns: [
        { name: '  A very long pattern name indeed  ', values: { on01: 7, note02: 99, len03: 0.3, vel04: 'x', length: 40, rate: 3 } },
        null, 'nonsense', { values: {} },
        ...Array.from({ length: 20 }, () => ({ values: { on02: 1 } })),
      ],
    };
    const set = normalizeStepPatterns(raw);
    expect(set.patterns).toHaveLength(PATTERN_COUNT);
    expect(set.patterns[0]).toEqual({ name: 'A very long', values: { note02: 24, len03: 0.25, length: 32 } });
    expect(set.patterns[1]).toBeNull();
    expect(set.patterns[2]).toBeNull();
    expect(set.patterns[3]).toEqual({ values: {} });
    expect(normalizeStepPatterns(set)).toEqual(set);
    expect(isStepPatterns(set)).toBe(true);
    expect(isStepPatterns({ v: 1, beats: [] })).toBe(false);
    // Empty ones at the end say nothing.
    expect(normalizeStepPatterns({ patterns: [{ values: {} }, null, null] }).patterns).toHaveLength(1);
  });

  it('Store keeps what plays in the playing pattern; an edit after it shows as edited', () => {
    const params = line(8);
    const stored = storePattern(null, params).patterns;
    expect(patternEdited(stored, params)).toBe(false);
    const edited = { ...params, [patternKey('note', 2)]: 12 };
    expect(patternEdited(stored, edited)).toBe(true);
    const again = storePattern(stored, edited);
    expect(again.params).toEqual({});
    expect(patternEdited(again.patterns, edited)).toBe(false);
  });

  it('Store, then a pad, keeps what plays in that pad and leaves the playing pattern as it was', () => {
    const params = line(8);
    const base = storePattern(null, params).patterns;
    const variation = { ...params, [patternKey('on', 3)]: 0 };
    const { patterns } = storePattern(base, variation, 6);
    expect(storedValues(patternAt(patterns, 6))).toEqual(patternValues(variation));
    expect(storedValues(patternAt(patterns, 1))).toEqual(patternValues(params));
    expect(patternEdited(patterns, variation)).toBe(true);
    expect(playingPattern(variation)).toBe(1);
  });

  it('picking the playing pattern again brings its stored state back; another one, its own', () => {
    const params = line(8);
    let set = storePattern(null, params).patterns;
    set = storePattern(set, line(5, 7), 4).patterns;
    const edited = { ...params, [patternKey('vel', 0)]: 30, rate: 9, euclid: 'on' };
    const back = switchPattern(set, edited, 1);
    expect({ ...edited, ...back.params }).toMatchObject({ ...patternValues(params), [PATTERN_PARAM]: 1, [PATTERN_NEXT_PARAM]: 0, rate: 9, euclid: 'on' });
    const four = switchPattern(set, edited, 4);
    expect(patternValues({ ...edited, ...four.params })).toEqual(patternValues(line(5, 7)));
    expect(playingPattern({ ...edited, ...four.params })).toBe(4);
    // A switch never touches the module's own values.
    expect(Object.keys(four.params).filter((key) => !PATTERN_KEYS.some((k) => k.key === key))).toEqual([PATTERN_PARAM, PATTERN_NEXT_PARAM]);
  });

  it('an empty pattern plays silence, and keeps the loop of a new module', () => {
    const { params } = switchPattern(storePattern(null, line(8)).patterns, line(8), 9);
    const values = patternValues(params);
    expect(Array.from({ length: 32 }, (_, i) => values[patternKey('on', i)])).toEqual(new Array(32).fill(0));
    expect([values.start, values.length]).toEqual([1, 16]);
  });

  it('names: up to 12 characters, "Pattern 7" without one, an empty pad can take one', () => {
    const set = renamePattern(null, line(8), 1, 'Walk up').patterns;
    expect(patternName(set, 1)).toBe('Walk up');
    expect(patternName(set, 7)).toBe('Pattern 7');
    const long = renamePattern(set, line(8), 7, 'Seven-eight in the night').patterns;
    expect(patternName(long, 7)).toBe('Seven-eight');
    expect(storedValues(patternAt(long, 7)).on01).toBe(0);
    expect(patternName(renamePattern(long, line(8), 1, '   ').patterns, 1)).toBe('Pattern 1');
    // Store keeps a pattern's name.
    expect(patternName(storePattern(set, line(4)).patterns, 1)).toBe('Walk up');
  });

  it('Paste and Clear act on a pad; on the playing one, what plays follows', () => {
    const params = line(8);
    const set = storePattern(null, params).patterns;
    const other = replacePattern(set, params, 3, { name: 'Copy', values: patternValues(line(4, 2)) });
    expect(other.params).toEqual({});
    expect(patternName(other.patterns, 3)).toBe('Copy');
    const here = replacePattern(other.patterns, params, 1, { values: patternValues(line(4, 2)) });
    expect(patternValues({ ...params, ...here.params })).toEqual(patternValues(line(4, 2)));
    const cleared = replacePattern(here.patterns, params, 1, null);
    expect(patternAt(cleared.patterns, 1)).toBeNull();
    expect(patternValues({ ...params, ...cleared.params }).on01).toBe(0);
  });

  it('at rest nothing waits: a beat of one session is never stored', () => {
    const params = { ...line(8), [PATTERN_PARAM]: 3, [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 512 };
    const rest = restingStepParams(params);
    expect(rest[PATTERN_NEXT_PARAM]).toBeUndefined();
    expect(rest[PATTERN_AT_PARAM]).toBeUndefined();
    expect(rest[PATTERN_PARAM]).toBe(3);
    const plain = line(8);
    expect(restingStepParams(plain)).toBe(plain);
  });
});

describe('step patterns: saved with the module', () => {
  const patterns: StepPatterns = { v: 1, patterns: [{ name: 'Root pulse', values: {} }, null, { name: 'Walk up', values: { length: 8, note03: 7 } }] };
  const slot = (): RackSlot => ({ slotId: 's', moduleId: STEP_SEQUENCER_ID, moduleVersion: '1.1.0', params: { [PATTERN_PARAM]: 3, [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 64, note03: 7, length: 8 }, pattern: patterns });

  it('a saved rack (and the main preset made of it) carries the 16 patterns and their names, at rest', () => {
    const rack = normalizeRack(makeRack())!;
    rack.bodies.world.dimensions[0].sound.rack.unshift(slot());
    const saved = restingRack(normalizeRack(JSON.parse(JSON.stringify(rack)))!);
    const kept = saved.bodies.world.dimensions[0].sound.rack[0];
    expect(kept.pattern).toEqual(patterns);
    expect(kept.params[PATTERN_PARAM]).toBe(3);
    expect(kept.params[PATTERN_NEXT_PARAM]).toBeUndefined();
    const preset = parsePreset(JSON.parse(JSON.stringify(createRackPreset('Main', rack))));
    if (preset.kind !== 'rack') throw new Error('a rack preset');
    const inPreset = preset.rack.bodies.world.dimensions[0].sound.rack[0];
    expect(inPreset.pattern).toEqual(patterns);
    expect(inPreset.params[PATTERN_AT_PARAM]).toBeUndefined();
    // A Drum Sequencer's beats are still read as beats.
    expect(saved.bodies.world.dimensions[0].sound.rack.every((s) => s.moduleId === STEP_SEQUENCER_ID || !isStepPatterns(s.pattern))).toBe(true);
  });

  it('a module preset carries them, and loading it brings them to another slot', () => {
    const preset = JSON.parse(JSON.stringify(createModulePreset('Lines', slot())));
    expect(preset.module.pattern).toEqual(patterns);
    expect(preset.module.params[PATTERN_NEXT_PARAM]).toBeUndefined();
    const registry = MODULE_CATALOG;
    const target: RackSlot = { slotId: 't', moduleId: STEP_SEQUENCER_ID, moduleVersion: '1.1.0', params: {} };
    const loaded = applyModulePreset(target, preset, registry);
    expect(loaded.pattern).toEqual(patterns);
    expect(loaded.params[PATTERN_PARAM]).toBe(3);
    expect(loaded.slotId).toBe('t');
    // One saved before patterns existed leaves the slot's own.
    const { pattern: _none, ...older } = preset.module;
    expect(applyModulePreset({ ...target, pattern: patterns }, { ...preset, module: older }, registry).pattern).toEqual(patterns);
  });
});

describe('step patterns: the launch grid and Shift', () => {
  const at = (beats: number, launchGridBars: number, running = true) => ({ running, beats, bar: { n: 4, d: 1 }, launchGridBars });

  it('a tap waits for the grid\'s next boundary, counted from beat 0', () => {
    expect(launchPlan(at(5.2, 1), false)).toEqual({ at: 8, bars: 1 });
    expect(launchPlan(at(5.2, 2), false)).toEqual({ at: 8, bars: 2 });
    expect(launchPlan(at(8.5, 2), false)).toEqual({ at: 16, bars: 2 });
    expect(launchPlan(at(5.2, 0.25), false)).toEqual({ at: 6, bars: 0.25 });
    expect(launchWords(at(5.2, 1), false)).toBe('in 1 bar');
    expect(launchWords(at(5.2, 2), false)).toBe('in 2 bars');
    expect(launchWords(at(5.2, 0.25), false)).toBe('in 1/4 bar');
    // A bar of 7/8 is 3.5 beats.
    expect(launchPlan({ running: true, beats: 4, bar: { n: 7, d: 2 }, launchGridBars: 1 }, false).at).toBe(7);
  });

  it('Shift flips it: with a grid set, at once; with the grid off, on the next bar', () => {
    expect(launchPlan(at(5.2, 1), true)).toEqual({ at: null, bars: 0 });
    expect(launchWords(at(5.2, 1), true)).toBe('now');
    expect(launchPlan(at(5.2, 0), false)).toEqual({ at: null, bars: 0 });
    expect(launchWords(at(5.2, 0), false)).toBe('now');
    expect(launchPlan(at(5.2, 0), true)).toEqual({ at: 8, bars: 1 });
    expect(launchWords(at(5.2, 0), true)).toBe('in 1 bar');
  });

  it('stopped, a switch is immediate whatever the grid and Shift', () => {
    for (const shift of [false, true]) for (const grid of [0, 1, 4]) {
      expect(launchPlan(at(5.2, grid, false), shift).at).toBeNull();
      expect(launchWords(at(5.2, grid, false), shift)).toBe('now');
    }
    expect(launchPlan(null, false).at).toBeNull();
  });

  it('a tap names the pattern and its beat; tapping the playing one, or the one waiting, takes it back', () => {
    const params = line(8);
    const set = storePattern(null, params).patterns;
    expect(pickPattern(set, params, 5, at(5.2, 1), false)).toEqual({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 });
    expect(pickPattern(set, params, 5, at(5.2, 1), true)).toEqual({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 0 });
    const waiting = { ...params, [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 };
    expect(pickPattern(set, waiting, 1, at(6, 1), false)).toEqual({ [PATTERN_NEXT_PARAM]: 0 });
    expect(pickPattern(set, waiting, 5, at(6, 1), false)).toEqual({ [PATTERN_NEXT_PARAM]: 0 });
    // The playing pattern, not edited: nothing. Edited: its stored state, on the grid like any other.
    expect(pickPattern(set, params, 1, at(6, 1), false)).toBeNull();
    expect(pickPattern(set, { ...params, vel01: 5 }, 1, at(6, 1), false)).toEqual({ [PATTERN_NEXT_PARAM]: 1, [PATTERN_AT_PARAM]: 8 });
  });

  it('the view names what plays and what waits, and draws a ring per pattern', () => {
    let set = renamePattern(storePattern(null, line(8)).patterns, line(8), 1, 'Walk up').patterns;
    set = renamePattern(storePattern(set, line(5), 5).patterns, line(8), 5, 'Night bass').patterns;
    const params = { ...line(8), vel01: 3, [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 };
    const view = patternsView(set, params, at(6.4, 1));
    expect(view.plays).toBe('1 Walk up plays, edited');
    expect(view.waits).toBe('5 Night bass in 2 beats');
    expect(view.pads.map((pad) => pad.state).slice(0, 6)).toEqual(['playing', 'empty', 'empty', 'empty', 'queued', 'empty']);
    expect(view.pads[0].steps).toHaveLength(8);
    expect(view.pads[4].steps).toHaveLength(5);
    expect(view.pads[1].steps).toEqual([]);
    // Longer the higher the note, faint (off) where it rests.
    expect(view.pads[0].steps[7].level).toBeGreaterThan(view.pads[0].steps[0].level);
    expect(patternsView(null, line(8)).plays).toBe('Pattern 1 plays');
  });
});

describe('step patterns: the launcher makes the switch', () => {
  /** A peer: its chain, what its voice was asked to launch, and its writes applied to the chain. */
  function peer(start: LauncherSlot) {
    let slot = start;
    const launches: { values: ParamValues | null; at?: number; done?: () => void }[] = [];
    const launcher = createPatternLauncher({
      chains: () => ({ I: [slot] }),
      launch: (_d, _s, values, at, done) => { launches.push({ values, at, done }); return true; },
      write: (_d, _s, patterns, params) => { slot = { ...slot, pattern: patterns, params: { ...slot.params, ...params } }; launcher.sync(); },
    });
    return {
      launcher, launches,
      get slot() { return slot; },
      set(params: ParamValues) { slot = { ...slot, params: { ...slot.params, ...params } }; launcher.sync(); },
    };
  }
  const base = (): LauncherSlot => {
    let set = storePattern(null, line(8)).patterns;
    set = storePattern(set, line(5, 7), 5).patterns;
    return { slotId: 's', moduleId: STEP_SEQUENCER_ID, params: line(8), pattern: set };
  };

  it('hands the voice the pattern\'s values for its beat, then writes them into the slot once they are in force', () => {
    const a = peer(base());
    a.set({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 });
    expect(a.launches).toHaveLength(1);
    expect(a.launches[0].at).toBe(8);
    expect(a.launches[0].values).toEqual(patternValues(line(5, 7)));
    // Until the beat, the slot's values are still the pattern that plays.
    expect(playingPattern(a.slot.params)).toBe(1);
    a.launches[0].done!();
    expect(playingPattern(a.slot.params)).toBe(5);
    expect(queuedPattern(a.slot.params)).toBeNull();
    expect(patternValues(a.slot.params)).toEqual(patternValues(line(5, 7)));
    // Nothing more to launch.
    expect(a.launches).toHaveLength(1);
  });

  it('a switch taken back takes the write back, and a late "in force" writes nothing', () => {
    const a = peer(base());
    a.set({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 });
    a.set({ [PATTERN_NEXT_PARAM]: 0 });
    expect(a.launches[1]).toMatchObject({ values: null });
    a.launches[0].done!();
    expect(playingPattern(a.slot.params)).toBe(1);
  });

  it('the first switch of a slot with no set keeps what played as pattern 1', () => {
    const a = peer({ slotId: 's', moduleId: STEP_SEQUENCER_ID, params: line(8) });
    a.set({ [PATTERN_NEXT_PARAM]: 2, [PATTERN_AT_PARAM]: 0 });
    a.launches[0].done!();
    expect(playingPattern(a.slot.params)).toBe(2);
    expect(storedValues(patternAt(a.slot.pattern as StepPatterns, 1))).toEqual(patternValues(line(8)));
  });

  it('two peers hearing the same switch, one late, end on the same pattern, launched for the same beat', () => {
    const a = peer(base());
    const b = peer(base());
    const tap = { [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 };
    a.set(tap);
    // The second hears it after the beat: it is handed the same beat, and its voice writes at once.
    b.set(tap);
    expect(b.launches[0].at).toBe(a.launches[0].at);
    expect(b.launches[0].values).toEqual(a.launches[0].values);
    a.launches[0].done!();
    b.launches[0].done!();
    expect(b.slot.params).toEqual(a.slot.params);
    expect(b.slot.pattern).toEqual(a.slot.pattern);
  });

  it('with nothing running the slot, the switch is made at once', () => {
    let slot: LauncherSlot = { ...base(), params: { ...line(8), [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 } };
    const launcher = createPatternLauncher({
      chains: () => ({ I: [slot] }),
      launch: () => false,
      write: (_d, _s, patterns, params) => { slot = { ...slot, pattern: patterns, params: { ...slot.params, ...params } }; },
    });
    launcher.sync();
    expect(playingPattern(slot.params)).toBe(5);
  });
  it('a host that writes the switch value by value makes it once: no value heard on the way is a switch to make again', () => {
    let slot = base();
    let launched = 0;
    const launcher = createPatternLauncher({
      chains: () => ({ I: [slot] }),
      // Nothing waits for a beat here: in force at once, as when stopped.
      launch: (_d, _s, values, _at, done) => { if (values) { launched += 1; done?.(); } return true; },
      // The running voice in play: the set, then each value on its own, each one heard.
      write: (_d, _s, patterns, params) => {
        slot = { ...slot, pattern: patterns };
        launcher.sync();
        Object.entries(params).forEach(([key, value]) => { slot = { ...slot, params: { ...slot.params, [key]: value } }; launcher.sync(); });
      },
    });
    slot = { ...slot, params: { ...slot.params, [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 0 } };
    launcher.sync();
    expect(launched).toBe(1);
    expect(playingPattern(slot.params)).toBe(5);
    expect(queuedPattern(slot.params)).toBeNull();
    // And the next switch is heard as a new one.
    slot = { ...slot, params: { ...slot.params, [PATTERN_NEXT_PARAM]: 1, [PATTERN_AT_PARAM]: 0 } };
    launcher.sync();
    expect(launched).toBe(2);
    expect(playingPattern(slot.params)).toBe(1);
  });

  it('"at once" is no beat: the voice is handed a beat that is never ahead, wherever the playhead is', () => {
    const a = peer(base());
    a.set({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 0 });
    expect(a.launches[0].at).toBe(Number.NEGATIVE_INFINITY);
    expect(frameOfBeat({ epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: -6, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 } }, a.launches[0].at!, 48000)).toBeNull();
  });

  it('a write the voice let go unmade (its unit rebuilt) is asked for again', async () => {
    const a = peer(base());
    a.set({ [PATTERN_NEXT_PARAM]: 5, [PATTERN_AT_PARAM]: 8 });
    (a.launches[0].done as (inForce?: boolean) => void)(false);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(a.launches).toHaveLength(2);
    expect(a.launches[1].at).toBe(8);
    a.launches[1].done!();
    expect(playingPattern(a.slot.params)).toBe(5);
  });
});

describe('a write scheduled on a beat', () => {
  const SR = 48000;
  const message = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
    epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 4, beatsPerSec: 2, loop: null, atFrame: 48000, tempoBpm: 120, bar: { n: 4, d: 1 }, ...patch,
  });
  const param = () => {
    const calls: [string, number, number?][] = [];
    const p: TimedParam = {
      setValueAtTime: (value, time) => { calls.push(['set', time, value]); },
      cancelScheduledValues: (time) => { calls.push(['cancel', time]); },
    };
    return { p, calls };
  };

  it('finds the frame a beat starts on, the wrap inside a loop, and nothing for a beat behind', () => {
    expect(frameOfBeat(message(), 8, SR)).toBe(48000 + 4 * 24000);
    expect(frameOfBeat(message(), 4, SR)).toBeNull();
    expect(frameOfBeat(message({ running: false }), 8, SR)).toBeNull();
    // Inside a loop of beats 0 … 6, a boundary at 8 is the wrap.
    expect(frameOfBeat(message({ loop: { start: 0, end: 6 } }), 8, SR)).toBe(48000 + 2 * 24000);
    expect(frameOfBeat(message({ beatsPerSec: 2.0085 }), 8, SR)).toBeCloseTo(48000 + (4 * SR) / 2.0085, 6);
  });

  it('schedules the values a lead ahead of the beat, and says so once they are in force', () => {
    vi.useFakeTimers();
    let now = 1;
    let m = message();
    const timed = createTimedWrites({ now: () => now, sampleRate: () => SR, message: () => m });
    const { p, calls } = param();
    const done = vi.fn();
    timed.set('s', [[p, 7]], 8, done);
    const time = (48000 + 4 * 24000 - LEAD_FRAMES) / SR;
    expect(calls).toEqual([['set', time, 7]]);
    expect(done).not.toHaveBeenCalled();
    // A tempo change: planned again from the new message.
    now = 1.5;
    m = message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 5, atFrame: 72000, beatsPerSec: 4 });
    timed.replan();
    const again = (72000 + 3 * 12000 - LEAD_FRAMES) / SR;
    expect(calls.slice(1)).toEqual([['cancel', time], ['set', again, 7]]);
    now = again + 0.01;
    vi.advanceTimersByTime(5000);
    expect(done).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('writes at once when stopped, when Stop comes while it waits, and for a beat already behind', () => {
    vi.useFakeTimers();
    let now = 1;
    let m: TransportMessage | null = message({ running: false });
    const timed = createTimedWrites({ now: () => now, sampleRate: () => SR, message: () => m });
    const a = param();
    const done = vi.fn();
    timed.set('a', [[a.p, 1]], 8, done);
    expect(a.calls).toEqual([['set', 1, 1]]);
    expect(done).toHaveBeenCalledTimes(1);
    // Waiting, then Stop: the switch is made at once.
    m = message();
    const b = param();
    timed.set('b', [[b.p, 2]], 8, done);
    now = 1.2;
    m = message({ running: false });
    timed.replan();
    expect(b.calls[b.calls.length - 1]).toEqual(['set', 1.2, 2]);
    expect(done).toHaveBeenCalledTimes(2);
    // A peer that hears it late.
    m = message({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 9 });
    const c = param();
    timed.set('c', [[c.p, 3]], 8, done);
    expect(c.calls).toEqual([['set', 1.2, 3]]);
    expect(done).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it('takes a waiting write back', () => {
    const timed = createTimedWrites({ now: () => 1, sampleRate: () => SR, message: () => message() });
    const { p, calls } = param();
    const done = vi.fn();
    timed.set('s', [[p, 7]], 8, done);
    expect(timed.cancel('s')).toBe(true);
    expect(calls[1][0]).toBe('cancel');
    expect(timed.cancel('s')).toBe(false);
    expect(done).not.toHaveBeenCalled();
    timed.dispose();
  });
});

describe('step sequencer: Euclid written into a row', () => {
  it('writes Euclid\'s rhythm into the On row over the loop and turns Euclid off', () => {
    const values: ParamValues = { ...line(32), start: 5, length: 12, euclid: 'on', euclidHits: 5, euclidRotate: 2 };
    const changes = applyEuclid(values);
    expect(changes.euclid).toBe('off');
    const row = euclidRow(values);
    // Only the loop's steps (stored 5 … 16) are written.
    expect(Object.keys(changes).filter((key) => key !== 'euclid').sort()).toEqual(Array.from({ length: 12 }, (_, p) => patternKey('on', 4 + p)).sort());
    for (let p = 0; p < 12; p += 1) expect(changes[patternKey('on', 4 + p)]).toBe(row[4 + p] ? 1 : 0);
    expect(row.filter(Boolean)).toHaveLength(5);
    // Written, the stored row plays what Euclid played.
    const after = { ...values, ...changes };
    expect(Array.from({ length: 12 }, (_, p) => (after[patternKey('on', 4 + p)] as number) > 0)).toEqual(Array.from({ length: 12 }, (_, p) => row[4 + p]));
  });

  it('into a lane: the rhythm says where, the shape how much, over the lane\'s own loop', () => {
    // A velocity lane of its own length (8), holding 40 … 100; three hits at positions 0, 3, 6.
    const values: ParamValues = { start: 3, length: 16, velLength: 8, euclidHits: 3, vel03: 40, vel04: 100, vel05: 70, vel06: 90, vel07: 55, vel08: 60, vel09: 60, vel10: 60 };
    expect(euclidValues(values, 'vel')).toEqual({ low: 40, high: 100 });
    const lane = (changes: ParamValues) => Array.from({ length: 8 }, (_, p) => changes[patternKey('vel', 2 + p)]);
    expect(Object.keys(applyEuclid(values, 'vel')).sort()).toEqual(['vel03', 'vel04', 'vel05', 'vel06', 'vel07', 'vel08', 'vel09', 'vel10']);
    // The steps between hold the low value; the hits climb to the high one, fall from it, climb and fall, or all take it.
    expect(lane(applyEuclid(values, 'vel', 'rise'))).toEqual([60, 40, 40, 80, 40, 40, 100, 40]);
    expect(lane(applyEuclid(values, 'vel', 'fall'))).toEqual([100, 40, 40, 80, 40, 40, 60, 40]);
    expect(lane(applyEuclid(values, 'vel', 'arch'))).toEqual([70, 40, 40, 100, 40, 40, 70, 40]);
    expect(lane(applyEuclid(values, 'vel', 'flat'))).toEqual([100, 40, 40, 100, 40, 40, 100, 40]);
    // Live Euclid is the On row's: a lane never turns it off, and never touches which steps play.
    expect(applyEuclid(values, 'vel').euclid).toBeUndefined();
  });

  it('the button walks the shapes: each press writes the next, and the lane keeps its low and high', () => {
    let values: ParamValues = { length: 8, euclidHits: 3, vel01: 40, vel02: 100 };
    const walked: string[] = [];
    for (let press = 0; press < 5; press += 1) {
      walked.push(euclidShape(values, 'vel'));
      values = { ...values, ...applyEuclid(values, 'vel') };
      expect(euclidValues(values, 'vel')).toEqual({ low: 40, high: 100 });
    }
    expect(walked).toEqual(['rise', 'fall', 'arch', 'flat', 'rise']);
    // Two hits climb and fall the same way as they climb … so that shape is passed over.
    let two: ParamValues = { length: 8, euclidHits: 2, vel01: 40, vel02: 100 };
    const twoWalked: string[] = [];
    for (let press = 0; press < 4; press += 1) {
      twoWalked.push(euclidShape(two, 'vel'));
      two = { ...two, ...applyEuclid(two, 'vel') };
    }
    expect(new Set(twoWalked).size).toBeGreaterThanOrEqual(3);
    // A lane as long as its hits has no steps between: the hits span low … high.
    const full: ParamValues = { length: 4, euclidHits: 4, note01: 0, note02: 12 };
    expect(Array.from({ length: 4 }, (_, p) => applyEuclid(full, 'pitch', 'rise')[patternKey('note', p)])).toEqual([0, 4, 8, 12]);
    // Lengths stay on their quarter steps.
    const len = applyEuclid({ length: 8, euclidHits: 3, len01: 0.25, len02: 1 }, 'len', 'rise');
    expect(Array.from({ length: 8 }, (_, p) => len[patternKey('len', p)])).toEqual([0.5, 0.25, 0.25, 0.75, 0.25, 0.25, 1, 0.25]);
  });

  it('a flat lane is spread by its field, so the first press already says something', () => {
    const flat: ParamValues = { length: 8, euclidHits: 3 };
    expect(euclidValues(flat, 'pitch')).toEqual({ low: 0, high: 7 });
    expect(euclidValues(flat, 'oct')).toEqual({ low: 0, high: 1 });
    expect(euclidValues(flat, 'len')).toEqual({ low: 0.5, high: 1 });
    expect(euclidValues(flat, 'vel')).toEqual({ low: 60, high: 100 });
    expect(euclidValues(flat, 'chance')).toEqual({ low: 50, high: 100 });
    // At the top of a range the low value moves instead.
    expect(euclidValues({ length: 4, note01: 24, note02: 24, note03: 24, note04: 24 }, 'pitch')).toEqual({ low: 17, high: 24 });
    expect(euclidValues({ length: 2, oct01: 3, oct02: 3 }, 'oct')).toEqual({ low: 2, high: 3 });
    const pitch = applyEuclid(flat, 'pitch');
    expect(Array.from({ length: 8 }, (_, p) => pitch[patternKey('note', p)])).toEqual([2, 0, 0, 5, 0, 0, 7, 0]);
  });
});

describe('the frame of a beat, from where the playhead is now', () => {
  const m: TransportMessage = { epoch: 1, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 15.6, beatsPerSec: 2, loop: { start: 8, end: 16 }, atFrame: 0, tempoBpm: 120, bar: { n: 4, d: 1 } };
  it('counts a beat as ahead after the loop wrapped since the message', () => {
    // 0.7 beats on: the playhead wrapped to 8.3. Beat 12 is 3.7 beats ahead.
    const now = 0.7 * 24000;
    expect(frameOfBeat(m, 12, 48000)).toBeNull();
    expect(frameOfBeat(m, 12, 48000, now)).toBeCloseTo(now + 3.7 * 24000, 3);
  });
  it('names the same frame for a beat ahead, however old the message', () => {
    const fresh = { ...m, secondsOrigin: 0, sharedSeconds: false, positionBeats: 9, loop: null };
    expect(frameOfBeat(fresh, 12, 48000, 12000)).toBeCloseTo(frameOfBeat(fresh, 12, 48000)!, 6);
    // A beat already behind where the playhead is now is not ahead, though it was at the message.
    expect(frameOfBeat(fresh, 9.2, 48000, 12000)).toBeNull();
  });
});
