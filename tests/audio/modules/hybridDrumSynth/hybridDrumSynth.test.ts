// @vitest-environment node
/**
 * The Hybrid Drum Synth (its SPEC): the kit plays on the Drum Sequencer's keys, every type sounds and
 * changes live, choke, the strike and its ring, headroom, key names, swap pads, rooms, a rack.
 */
import { describe, it, expect } from 'vitest';
import hybridDrumSynthModule, { HYBRID_DRUM_MANIFEST } from '../../../../src/audio/modules/instruments/hybridDrumSynth/latest';
import { MAX_RING_SECONDS, PADS, TYPES, kitPads, padKey, padLanes, padLengths, padNow, swapPads } from '../../../../src/audio/modules/instruments/hybridDrumSynth/v1/voice';
import { figureBox } from '../../../../src/audio/modules/screenKit';
import { hybridDrumScreen, honeycomb, kitScene } from '../../../../src/audio/modules/instruments/hybridDrumSynth/v1/screen';
import { isMappable, listParams, validateDefinition, validateManifest, uncontrolledParams } from '../../../../src/audio/modules/schema';
import { keyLabel } from '../../../../src/audio/notes/keyNames';
import { DEFAULT_NOTES, DEFAULT_PATTERN } from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import type { ParamValues } from '../../../../src/rack/types';
import { normalizeRack, validateRack } from '../../../../src/rack/index';
import { makeRack } from '../../../rack/fixtures';
import { kit, peak, peak2, peakDb, SR } from './render';
import { tunedLanes } from '../../../../src/audio/modules/engines/faust/noteVoicesProcessor';

const ms = (t: number) => Math.round((t / 1000) * SR);
const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
const rms = (x: Float32Array, from: number, to: number) => {
  let s = 0;
  for (let i = from; i < to; i += 1) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, to - from));
};
/** The largest step between two samples in a window: a click shows here. */
const maxStep = (x: Float32Array, from: number, to: number) => {
  let m = 0;
  for (let i = Math.max(1, from); i < to; i += 1) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
  return m;
};
/** Pad 1 (key 36) as this type, the rest of the kit as it is. */
const asType = (type: string, more: ParamValues = {}): ParamValues => ({ [padKey('type', 1)]: type, ...more });

describe('Hybrid Drum Synth: the module', () => {
  it('is a valid kit: Velocity and Voices of the notes kit, every pad value through the lanes', () => {
    expect(validateDefinition(hybridDrumSynthModule).errors.map((e) => `${e.path}: ${e.message}`)).toEqual([]);
    expect(HYBRID_DRUM_MANIFEST.notesMode).toBe('kit');
    const uncontrolled = uncontrolledParams(HYBRID_DRUM_MANIFEST);
    expect(uncontrolled.has('tune01') && uncontrolled.has('choke16') && uncontrolled.has('decay')).toBe(true);
    expect(uncontrolled.has('velocity') || uncontrolled.has('level') || uncontrolled.has('highPass')).toBe(false);
    expect(uncontrolled.has('tone') && uncontrolled.has('mute16')).toBe(true);
    // 16 × 10 pad values, the kit's six, the 16 mutes, Voices.
    expect(listParams(HYBRID_DRUM_MANIFEST)).toHaveLength(183);
  });

  it('holds a kit to its own rules: dsp.lanes only on a kit, Velocity still required, no mono or envelope asked', () => {
    const m = HYBRID_DRUM_MANIFEST as unknown as Record<string, unknown> & { groups: Array<{ params: Array<{ key: string }> }> };
    const without = (key: string) => ({ ...m, groups: m.groups.map((g) => ({ ...g, params: g.params.filter((p) => p.key !== key) })) });
    expect(validateManifest(m).errors).toEqual([]);
    expect(validateManifest(without('velocity')).errors.map((e) => e.path)).toContain('velocity');
    const { notesMode: _mode, ...pitched } = m;
    expect(validateManifest(pitched).errors.map((e) => e.path)).toEqual(expect.arrayContaining(['dsp.lanes', 'attack', 'mono']));
  });

  it('maps every live float from its default: at rest an axis changes nothing; types and chokes are never mapped', () => {
    for (const { param } of listParams(HYBRID_DRUM_MANIFEST)) {
      if (param.type === 'enum') {
        expect(isMappable(param), param.key).toBe(false);
        continue;
      }
      if (!isMappable(param)) continue;
      expect(param.mapping?.equilibrium, param.key).toBe(param.default);
      expect(param.description, param.key).toBeTruthy();
    }
  });

  it('sits its pads on the Drum Sequencer\'s first sixteen voices, and leaves Empty and its key out', () => {
    expect(PADS.map((p) => p.key)).toEqual(DEFAULT_NOTES.slice(0, 16));
    expect(kitPads({}, { sampleRate: SR }).map((p) => p.key)).toEqual(DEFAULT_NOTES.slice(0, 16));
    expect(kitPads({ [padKey('type', 3)]: 'empty' }, { sampleRate: SR }).map((p) => p.key)).not.toContain(37);
    // Hats share choke group 1; a strike rings at most 10 s.
    const pads = kitPads({}, { sampleRate: SR });
    expect(pads.filter((p) => p.choke === 1).map((p) => p.key)).toEqual([42, 46]);
    expect(Math.max(...kitPads({ [padKey('type', 1)]: 'bell', [padKey('decay', 1)]: 8, decay: 400 }, { sampleRate: SR }).map((p) => p.busy))).toBe(10);
  });

  it('names its keys: GM\'s while a pad keeps its type, the type\'s otherwise; an Empty pad\'s key is silent', () => {
    const names = (values: ParamValues, key: number) => keyLabel(hybridDrumSynthModule.keymap(values), key);
    expect(names({}, 36).name).toBe('Bass Drum 1');
    expect(names({}, 36).short).toBe('Kick');
    expect(names({ [padKey('type', 4)]: 'bell' }, 39).name).toBe('Bell');
    const empty = names({ [padKey('type', 5)]: 'empty' }, 42);
    expect(empty.silent).toBe(true);
    expect(names({}, 60).silent).toBe(true);
  });
});

describe('Hybrid Drum Synth: the sound', { timeout: 120000 }, () => {
  it('plays every pad of the default kit on its key', () => {
    for (const pad of PADS) {
      const k = kit();
      k.strike(pad.key, 0);
      expect(peakDb(k.render(SR / 2)[0]), pad.name).toBeGreaterThan(-20);
    }
  });

  it('peaks each type alone at one level, near −10 dBFS at the output (its designed level); Empty is silent', () => {
    for (const t of TYPES) {
      const k = kit(asType(t.id));
      k.strike(36, 0);
      const level = db(peak2(k.render(SR * 3)));
      if (t.id === 'empty') expect(level).toBeLessThan(-150);
      else expect(level, t.id).toBeCloseTo(-9.9, 0);
    }
  });

  it('rings longer with Decay, never louder: Bell and Tom at ×0.125 and ×8 peak within 3 dB', () => {
    for (const type of ['bell', 'tom']) {
      const peakAt = (decay: number) => {
        const k = kit(asType(type, { [padKey('decay', 1)]: decay }));
        k.strike(36, 0);
        return peakDb(k.render(SR)[0]);
      };
      expect(Math.abs(peakAt(0.125) - peakAt(8)), type).toBeLessThan(3);
    }
  });

  it('changes a ringing pad\'s type with no click: the modes glide to their new places', () => {
    const k = kit(asType('tom', { [padKey('decay', 1)]: 4 }));
    k.strike(36, 0);
    const [before] = k.render(ms(200));
    k.set(asType('bell', { [padKey('decay', 1)]: 4 }));
    const [after] = k.render(ms(200));
    const ringStep = maxStep(before, ms(100), before.length);
    // Over the switch, no step bigger than the ring's own (a jump would be a click) …
    expect(maxStep(after, 0, ms(10))).toBeLessThan(2 * Math.max(ringStep, maxStep(after, ms(50), after.length)));
    // … and it rings on, now as the bell.
    expect(rms(after, ms(100), ms(200))).toBeGreaterThan(0.2 * rms(before, ms(100), ms(200)));
  });

  it('chokes: the closed hat cuts the open hat within ≈ 5 ms', () => {
    const open = kit();
    open.strike(46, 0);
    const alone = open.render(ms(200))[0];
    const both = kit();
    both.strike(46, 0);
    both.strike(42, ms(50));
    const cut = both.render(ms(200))[0];
    // 60 ms on, the open hat would still ring; choked, only the closed hat's short tail is left, then nothing.
    expect(rms(alone, ms(130), ms(200))).toBeGreaterThan(10 * rms(cut, ms(130), ms(200)));
  });

  it('clears a stolen ring: a Kick that steals a ringing Bell\'s lane starts from still modes', () => {
    // Pads 2 … 8 short Woods: eight lanes busy, so pad 9 (a Kick) steals the Bell's (pad 1), striking
    // at ≈ 214 ms after the 5 ms fade. The reference is the same beat with the Bell's body at −59 dB:
    // the same steal, next to nothing left in the modes.
    const beat = (bellBody: number) => {
      const k = kit(asType('bell', {
        [padKey('body', 1)]: bellBody,
        ...Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map((pad) => [padKey('type', pad), 'wood'])),
        [padKey('type', 9)]: 'kick',
      }));
      k.strike(36, 0);
      for (let pad = 2; pad <= 9; pad += 1) k.strike(PADS[pad - 1].key, ms(200 + pad));
      return k.render(ms(300))[0];
    };
    const stolen = beat(0);
    const quiet = beat(-59);
    // Uncleared, the bell's energy rings on in the kick's modes: ≈ 20 % louder over these 15 ms.
    for (const at of [215, 225, 240]) expect(rms(stolen, ms(at), ms(at + 15)) / rms(quiet, ms(at), ms(at + 15)), `${at} ms`).toBeCloseTo(1, 1);
  });

  it('strikes a ringing pad again from where it is: no dip, and the oscillator runs on, no phase reset', () => {
    // The tom's oscillator alone (its body off), struck again right on a crest of its ring: running
    // on, the crest's sample keeps its size (the attack only adds); reset, it would read sin 0 = 0.
    const values = asType('tom', { [padKey('body', 1)]: -60 });
    const once = kit(values);
    once.strike(36, 0);
    const [ring] = once.render(ms(200));
    let at = ms(95);
    for (let i = ms(95); i < ms(105); i += 1) if (Math.abs(ring[i]) > Math.abs(ring[at])) at = i;
    const twice = kit(values);
    twice.strike(36, 0);
    twice.strike(36, at);
    const [x] = twice.render(ms(200));
    expect(Math.abs(x[at])).toBeGreaterThanOrEqual(0.99 * Math.abs(ring[at]));
    expect(rms(x, at, at + ms(2))).toBeGreaterThan(rms(x, at - ms(2), at));
  });

  it('starts the oscillator\'s phase at 0 only from silence: two lone strikes sound alike', () => {
    const k = kit(asType('tom', { [padKey('body', 1)]: -60 }));
    k.strike(36, 0);
    k.strike(36, SR * 4);
    const [x] = k.render(SR * 4 + ms(50));
    for (let i = 0; i < ms(20); i += 1) expect(Math.abs(x[i] - x[SR * 4 + i]), `sample ${i}`).toBeLessThan(1e-3);
  });

  it('keeps its peak under 0 dBFS on a busy beat: kick, snare, open hat and crash at once, then the default beat at 127', () => {
    const k = kit();
    [36, 38, 46, 49].forEach((key) => k.strike(key, 0));
    const once = peak2(k.render(SR));
    expect(db(once)).toBeLessThan(0);
    // The Drum Sequencer's default beat, two bars at 120 BPM, every hit at velocity 127.
    const beat = kit();
    const step = ms(125);
    for (let bar = 0; bar < 2; bar += 1) {
      for (const [voice, s] of DEFAULT_PATTERN.beats[0].hits) beat.strike(DEFAULT_NOTES[voice], (bar * 16 + s) * step);
    }
    expect(db(peak2(beat.render(32 * step + SR)))).toBeLessThan(0);
  });

  it('plays the same on every peer but its noise: an oscillator is sample-identical, a snare\'s wires are not', () => {
    const play = (values: ParamValues, offset: number) => {
      const k = kit(values);
      // A peer that started earlier: its noise has run on.
      if (offset) k.render(offset);
      k.strike(36, offset + 128);
      return k.render(ms(100) + 128)[0].slice(128);
    };
    // The strike's own noise burst (into the body) is noise too: the oscillator alone, every type that has a sine.
    for (const type of ['kick', 'tom', 'rim']) {
      const values = asType(type, { [padKey('body', 1)]: -60, [padKey('noise', 1)]: -60 });
      const a = play(values, 0);
      const b = play(values, 4096);
      expect(peak(new Float32Array(a.map((v, i) => v - b[i]))), type).toBeLessThan(1e-4);
    }
    const a = play(asType('snare'), 0);
    const b = play(asType('snare'), 4096);
    expect(peak(new Float32Array(a.map((v, i) => v - b[i])))).toBeGreaterThan(1e-3);
  });
});

describe('Hybrid Drum Synth: swap pads and the screen', () => {
  it('caps every layer at the longest ring (10 s): a Cymbal at Decay ×8 and kit Decay 400 % falls inside it', () => {
    const values: ParamValues = { decay: 400, [padKey('type', 1)]: 'cymbal', [padKey('decay', 1)]: 8 };
    const p = padNow(values, 1);
    const lengths = padLengths(p);
    expect(p.length).toBeGreaterThan(MAX_RING_SECONDS * 1000);
    for (const ms of Object.values(lengths)) expect(ms).toBeLessThanOrEqual(MAX_RING_SECONDS * 1000);
    // Each layer's fall reaches −60 dB within it.
    const slowest = 0.001 ** (1 / (MAX_RING_SECONDS * SR));
    const lanes = padLanes(p, SR);
    expect(lanes.oDecay).toBeLessThanOrEqual(slowest);
    expect(lanes.nTailK).toBeLessThanOrEqual(slowest);
    for (const m of 'ABCDEFGH') expect(lanes[`r${m}`]).toBeLessThanOrEqual(slowest ** 2);
  });

  it('recomputes only the pad a value moves: the others keep their objects, so the unit sees them alike', () => {
    const before = kitPads({}, { sampleRate: SR });
    const after = kitPads({ [padKey('tune', 2)]: 3 }, { sampleRate: SR });
    expect(after[1]).not.toBe(before[1]);
    expect(after.filter((pad, i) => pad === before[i])).toHaveLength(before.length - 1);
    // Two kits taking turns (two dimensions) keep each other's pads.
    const other = { tune: 2 };
    kitPads(other, { sampleRate: SR });
    expect(kitPads({}, { sampleRate: SR })[0]).toBe(before[0]);
    // The kit's own Tune reads into every pad.
    expect(kitPads({ tune: 1 }, { sampleRate: SR }).some((pad, i) => pad === before[i])).toBe(false);
  });

  it('swaps two pads\' sounds, keys unchanged: only what differs, in one commit', () => {
    const values: ParamValues = { [padKey('tune', 2)]: 3 };
    const swapped = swapPads(values, 1, 2);
    expect(swapped).toMatchObject({ type01: 'snare', type02: 'kick', tune01: 3, tune02: 0 });
    expect(Object.keys(swapped).every((key) => /^(type|tune|decay|tone|snap|body|noise|level|pan|choke)0[12]$/.test(key))).toBe(true);
    expect(swapPads(values, 4, 4)).toEqual({});
    // The kit after it: pad 1's key now strikes the snare.
    const pads = kitPads({ ...values, ...swapped }, { sampleRate: SR });
    expect(pads[0].key).toBe(36);
    expect(pads[0].lanes).toEqual(kitPads(values, { sampleRate: SR })[1].lanes);
  });

  it('drops a pad on another through the screen: one commit of every value', () => {
    const commits: Array<Record<string, number | string>> = [];
    const screen = hybridDrumScreen({}, { onParamsCommit: (v) => commits.push({ ...v }) });
    const taps = typeof screen.taps === 'function' ? screen.taps({ half: 0.5, unit: 300 }) : screen.taps!;
    expect(taps).toHaveLength(16);
    taps[0].onDrop!(1);
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ type01: 'snare', type02: 'kick' });
  });

  it('selects and auditions a pad on a tap; an Empty pad is selected, silent', () => {
    const pages: Array<[string, number]> = [];
    const played: number[] = [];
    const screen = hybridDrumScreen({ [padKey('type', 3)]: 'empty' }, { onPageChange: (g, i) => pages.push([g, i]), onAudition: (key) => played.push(key) });
    const taps = typeof screen.taps === 'function' ? screen.taps({ half: 0.5, unit: 300 }) : screen.taps!;
    taps[1].onTap();
    taps[2].onTap();
    expect(pages).toEqual([['pad', 1], ['pad', 2]]);
    expect(played).toEqual([38]);
  });

  it('draws the kit within the budget, every state: ≤ 140 items', () => {
    const frame = { half: 0.75, unit: 290 };
    const lit = { level: new Array(16).fill(0.8), age: new Array(16).fill(20) };
    const idle = { level: new Array(16).fill(0), age: new Array(16).fill(Infinity) };
    expect(kitScene({ tune: -2.5 }, 1, lit, frame).length).toBeLessThanOrEqual(140);
    expect(kitScene({}, 1, idle, { ...frame, drag: { from: 0, over: 1, at: [0, 0.5] } }).length).toBeLessThanOrEqual(140);
  });

  it('fits the honeycomb between the rails at every drawer and play size', () => {
    // Drawer Full, Compact, play landscape: the plot's half-width in heights and its px a unit.
    for (const [half, unit] of [[0.86, 290], [0.95, 160], [1.3, 84]] as const) {
      const { left, right } = figureBox(half, unit);
      const { r, at } = honeycomb(half, unit);
      expect(r).toBeGreaterThan(0);
      for (let pad = 1; pad <= 16; pad += 1) {
        const [x, y] = at(pad);
        // Pointy-top: √3/2 · r to each side.
        expect(x - (Math.sqrt(3) / 2) * r).toBeGreaterThanOrEqual(left - 1e-9);
        expect(x + (Math.sqrt(3) / 2) * r).toBeLessThanOrEqual(right + 1e-9);
        expect(y - r).toBeGreaterThanOrEqual(0);
        expect(y + r).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a sounding pad\'s edge ripples with its sound; at rest, and muted, it is a plain hexagon', () => {
    const frame = { half: 0.86, unit: 290 };
    const lights = { level: new Array(16).fill(0), age: new Array(16).fill(Infinity) };
    lights.level[0] = 0.9;
    lights.age[0] = 10;
    // The cells: lit in the accent, or at rest at 0.05 (the drawings' outlines carry 0.07).
    const cells = (values: Record<string, number>) => kitScene(values, 2, lights, frame).filter((item) => item.close && (item.fill === 'accent' || item.fillOp === 0.05));
    expect(cells({})[0].pts).toHaveLength(96);
    expect(cells({})[1].pts).toHaveLength(6);
    const muted = cells({ mute01: 1 })[0];
    expect(muted.pts).toHaveLength(6);
    expect(muted.dash).toBe('2 3');
  });

  it('mutes a pad from the screen (Shift-tap or a hold): a muted pad leaves the kit and is never auditioned', () => {
    const commits: Array<[string, number | string]> = [];
    const played: number[] = [];
    const screen = hybridDrumScreen({ mute02: 1 }, { onParamCommit: (k, v) => commits.push([k, v]), onAudition: (key) => played.push(key) });
    const taps = typeof screen.taps === 'function' ? screen.taps({ half: 0.86, unit: 290 }) : screen.taps!;
    expect(taps.every((t) => t.plays)).toBe(true);
    taps[0].onAlt!();
    taps[1].onAlt!();
    expect(commits).toEqual([['mute01', 1], ['mute02', 0]]);
    taps[1].onTap();
    expect(played).toEqual([]);
    expect(kitPads({ mute02: 1 }, { sampleRate: SR }).map((p) => p.key)).not.toContain(38);
  });

  it('folds the kit\'s Tone into every pad\'s', () => {
    expect(padNow({ tone: 40 }, 2).tone).toBeCloseTo(0.4);
    expect(padNow({ tone: 80, tone15: 40 }, 15).tone).toBe(1);
    expect(kitPads({ tone: 50 }, { sampleRate: SR })[1].lanes).not.toEqual(kitPads({}, { sampleRate: SR })[1].lanes);
  });
});

describe('Hybrid Drum Synth: in a rack', () => {
  it('round-trips in World I behind a Drum Sequencer, pads edited and an axis on a pad', () => {
    const raw = makeRack();
    const world = raw.bodies.world.dimensions[0];
    world.sound.rack = [
      { slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: {} },
      { slotId: 'k', moduleId: 'ps.hybridDrumSynth', moduleVersion: '1.0.0', params: { type04: 'bell', tune04: 5, choke07: '2', decay: 150, polyphony: 12 } },
    ];
    world.axes.x.mappings = [{ module: 'k', parameter: 'decay06', min: 2.4, equilibrium: 6, max: 8, curveLow: 'exp', curveHigh: 'exp' }];
    const rack = normalizeRack(raw)!;
    expect(normalizeRack(JSON.parse(JSON.stringify(rack)))).toEqual(rack);
    const resolveNotes = (id: string, version: string | null, params: ParamValues) => MODULE_CATALOG.resolveNotes(id, version, params);
    const resolveKind = (id: string) => MODULE_CATALOG.get(id)?.kind;
    const ours = validateRack(rack, { resolveNotes, resolveKind }).errors.filter((e) => e.path.startsWith('bodies.world.dimensions[0]'));
    expect(ours.map((e) => `${e.code} ${e.message}`)).toEqual([]);
  });
});

describe('a strike\'s tune on the Hybrid Drum Synth', () => {
  it('moves a pad exactly as the kit\'s own Tune would: every lane, every pad', () => {
    for (const tune of [-12, -5, 3, 7, 12]) {
      const pads = kitPads({}, { sampleRate: SR });
      const wanted = kitPads({ tune }, { sampleRate: SR });
      expect(wanted.length).toBe(pads.length);
      pads.forEach((pad, i) => {
        const got = tunedLanes(pad, tune);
        const want = wanted[i].lanes;
        for (const name of Object.keys(want)) {
          // The metal's squares only where the pad has them.
          if (name === 'oMetalHz' && want.oMetal === 0) expect(got.oMetal).toBe(0);
          else expect(got[name], `pad ${pad.key} ${name} at ${tune}`).toBeCloseTo(want[name], 9);
        }
      });
    }
  });

  it('lets go of a mode a tune turns out of reach, and brings back one a tune turns within it, as the kit\'s Tune does', () => {
    // A shaker's jingles sit high: at +12 some pass Nyquist's reach, and from there −12 brings them back.
    const bell = { [padKey('type', 8)]: 'shaker' };
    const at = (tune: number) => kitPads({ ...bell, tune }, { sampleRate: SR })[7];
    for (const [base, tune] of [[0, 12], [12, -12], [12, -7], [-12, 24]]) {
      const got = tunedLanes(at(base), tune);
      const want = at(base + tune).lanes;
      for (const name of Object.keys(want)) if (/^[cgr][A-H]$/.test(name)) expect(got[name], `${name} from ${base} by ${tune}`).toBeCloseTo(want[name], 9);
    }
    // And the test means something: a mode is out of reach at +12 that rings at 0.
    const silent = (lanes: Readonly<Record<string, number>>) => 'ABCDEFGH'.split('').filter((m) => lanes[`g${m}`] === 0).length;
    expect(silent(at(12).lanes)).toBeGreaterThan(silent(at(0).lanes));
  });

  it('leaves a pad with no pitch as it is: noise alone plays untuned', () => {
    // The clap: bursts of air, no oscillator and no body.
    const clap = kitPads({}, { sampleRate: SR }).find((pad) => pad.key === PADS[3].key)!;
    expect(clap.pitch).toBeUndefined();
    expect(tunedLanes(clap, 7)).toBe(clap.lanes);
    // So do the maracas, whose body is off (−60 dB); every other pad of the default kit has a pitch.
    const maracas = PADS[11].key;
    kitPads({}, { sampleRate: SR }).forEach((pad) => {
      if (pad === clap || pad.key === maracas) expect(pad.pitch, `pad ${pad.key}`).toBeUndefined();
      else expect(pad.pitch, `pad ${pad.key}`).toBeDefined();
    });
  });

  it('sounds a tuned strike as the kit\'s own Tune would, sample for sample, on the snare, a tom and the ride', () => {
    for (const pad of [2, 8, 10]) {
      const key = PADS[pad - 1].key;
      // The pad struck with a tune of 7 …
      const tuned = kit();
      tuned.worklet.post({ type: 'ps-note', op: 'on', id: 'tuned', pitch: key, velocity: 1, time: tuned.worklet.currentFrame / SR, source: 'test', dimension: 'I', tune: 7 });
      const got = tuned.render(SR / 4)[0];
      // … and the pad struck plain on a kit tuned 7 up.
      const plain = kit({ tune: 7 });
      plain.strike(key, 0);
      const want = plain.render(SR / 4)[0];
      expect(peak(want)).toBeGreaterThan(0.01);
      let worst = 0;
      for (let n = 0; n < want.length; n += 1) worst = Math.max(worst, Math.abs(got[n] - want[n]));
      expect(worst, `pad ${pad}`).toBeLessThan(1e-4);
      // And it is not the untuned pad.
      const untuned = kit();
      untuned.strike(key, 0);
      const other = untuned.render(SR / 4)[0];
      let apart = 0;
      for (let n = 0; n < want.length; n += 1) apart = Math.max(apart, Math.abs(got[n] - other[n]));
      expect(apart, `pad ${pad}`).toBeGreaterThan(0.01);
    }
  });
});
