// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  DEFAULT_PATTERN, MAX_DRUM_HITS, drumParams, drumProgram, drumStrikesBetween, nextLaunchStep, normalizeDrumPattern, stepStrikes, voiceKey,
} from '../../../../src/audio/modules/midi-effects/drumSequencer/v1/drums';
import { DrumPlayer, type DrumOp, type DrumsSetup } from '../../../../src/audio/modules/engines/faust/drumPlayer';
import { tunedPitch } from '../../../../src/audio/notes/noteVoices';
import { barLength, type TransportMessage } from '../../../../src/audio/modules/engines/faust/musicalTime';
import type { DrumHit, DrumPattern, ParamValues } from '../../../../src/rack/types';
import { validateDefinition, slotNotes, switchValues } from '../../../../src/audio/modules/schema';
import drumSequencerModule from '../../../../src/audio/modules/midi-effects/drumSequencer/latest';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { restingDrumParams } from '../../../../src/rack';

const SR = 48000;
const BLOCK = 128;

const transport = (patch: Partial<TransportMessage> = {}): TransportMessage => ({
  epoch: 0, running: true, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: 0, tempoBpm: 120, bar: barLength(4, 4), launchGridBars: 1, ...patch,
});

const pattern = (hits: DrumHit[], bars: 1 | 2 | 4 | 8 = 1, more: DrumPattern['beats'] = []): DrumPattern => ({ v: 1, beats: [{ bars, hits }, ...more] });
const hit = (voice: number, step: number, patch: Partial<{ vel: number; chance: number; ratchet: number; offset: number }> = {}): DrumHit =>
  [voice, step, patch.vel ?? 100, patch.chance ?? 100, patch.ratchet ?? 1, patch.offset ?? 0];

const setup = (p: DrumPattern, values: ParamValues = {}, seed = 1): DrumsSetup => ({ pattern: p, values, seed, slot: 7, dimension: 'I', bypass: false });

/** Run the player block by block for `frames`, collecting its ops. */
function run(player: DrumPlayer, frames: number, from = 0): DrumOp[] {
  const ops: DrumOp[] = [];
  for (let f = from; f < from + frames; f += BLOCK) ops.push(...player.block(f, BLOCK, SR).ops);
  return ops;
}
const ons = (ops: DrumOp[]) => ops.filter((o): o is Extract<DrumOp, { op: 'on' }> => o.op === 'on').sort((a, b) => a.frame - b.frame);

const strikes = (p: DrumPattern, values: ParamValues, from: number, to: number, seed = 1) => {
  const params = drumParams(values);
  return drumStrikesBetween(drumProgram(p, params.pads), params, from, to, { seed, slot: 7 });
};

describe('the module', () => {
  it('is a valid player generator in the catalog, adding no lanes', () => {
    const { ok, errors } = validateDefinition(drumSequencerModule);
    expect(errors).toEqual([]);
    expect(ok).toBe(true);
    expect(MODULE_CATALOG.get('ps.drumSequencer')).toBe(drumSequencerModule);
    expect(slotNotes(drumSequencerModule.manifest)).toEqual({ kind: 'generator', lanesPerLane: 1 });
  });
});

describe('drum strikes (the model)', () => {
  it('plays the default beat: four on the floor, backbeat, off-beat hats', () => {
    const got = strikes(DEFAULT_PATTERN, {}, 0, 16).map((s) => [s.step, s.key]);
    expect(got).toEqual([[0, 36], [2, 42], [4, 36], [4, 38], [6, 42], [8, 36], [10, 42], [12, 36], [12, 38], [14, 42]]);
  });

  it('swings odd steps by 2 × swing − 1 of a step, never even ones', () => {
    const p = pattern([hit(0, 0), hit(0, 1)]);
    expect(strikes(p, { swing: 75 }, 0, 16).map((s) => s.at)).toEqual([0, 1.5]);
    expect(strikes(p, { swing: 50 }, 0, 16).map((s) => s.at)).toEqual([0, 1]);
  });

  it('ratchets inside the step, each strike at most 1/r long', () => {
    const got = strikes(pattern([hit(0, 0, { ratchet: 4 })]), { [voiceKey('gate', 0)]: 4 }, 0, 1);
    expect(got.map((s) => [s.at, s.length])).toEqual([[0, 0.25], [0.25, 0.25], [0.5, 0.25], [0.75, 0.25]]);
  });

  it('chance: 100 % always, 50 % about half, the same for the same seed', () => {
    const p = pattern([hit(0, 0, { chance: 50 })]);
    let played = 0;
    for (let bar = 0; bar < 10000; bar += 1) played += strikes(p, {}, bar * 16, bar * 16 + 16).length;
    expect(played / 10000).toBeGreaterThan(0.48);
    expect(played / 10000).toBeLessThan(0.52);
    const a = strikes(p, {}, 0, 1600, 3).map((s) => s.at);
    expect(strikes(p, {}, 0, 1600, 3).map((s) => s.at)).toEqual(a);
    expect(strikes(p, {}, 0, 1600, 4).map((s) => s.at)).not.toEqual(a);
    expect(strikes(pattern([hit(0, 0)]), {}, 0, 1600).length).toBe(100);
  });

  it('level scales velocity; human stays inside its range and is seeded', () => {
    expect(strikes(pattern([hit(0, 0, { vel: 100 })]), { level01: 50 }, 0, 1)[0].velocity).toBe(50);
    const human = strikes(pattern([hit(0, 0)]), { human: 100 }, 0, 1600);
    for (const s of human) expect(Math.abs(s.at - s.step)).toBeLessThanOrEqual(0.125 + 1e-9);
    expect(new Set(human.map((s) => s.at - s.step)).size).toBeGreaterThan(50);
  });

  it('clamps a step\'s total shift to −0.5 … +0.95', () => {
    const got = strikes(pattern([hit(0, 1, { offset: 50 })]), { swing: 75 }, 0, 16);
    expect(got[0].at).toBeCloseTo(1.95);
  });

  it('switches beats from their anchors: the new beat starts at its step 1', () => {
    const p = pattern([hit(0, 0)], 1, [{ bars: 1, hits: [hit(1, 0), hit(1, 3)] }]);
    // Beat 2 from step 20: its step 1 is 20, its step 4 is 23.
    const got = strikes(p, { beat: 2, beatAt: 20, beatPrev: 1, beatPrevAt: 0 }, 0, 40).map((s) => [s.voice, s.step]);
    expect(got).toEqual([[0, 0], [0, 16], [1, 20], [1, 23], [1, 36], [1, 39]]);
  });

  it('FX: density drops quiet notes, velocity scales, transpose folds, reverse plays backwards', () => {
    const p = pattern([hit(0, 0, { vel: 40 }), hit(0, 2, { vel: 120 })]);
    expect(strikes(p, { fx1Type: 'density', fx1Amount: 50 }, 0, 16).map((s) => s.step)).toEqual([2]);
    expect(strikes(p, { fx1Type: 'velocity', fx1Amount: 50 }, 0, 16).map((s) => s.velocity)).toEqual([20, 60]);
    expect(strikes(pattern([hit(0, 0)]), { fx1Type: 'transpose', fx1Amount: 100, note01: 120 }, 0, 1)[0].key).toBe(120);
    expect(strikes(p, { fx1Type: 'reverse', fx1Amount: 100, fx2Amount: 0 }, 0, 16).map((s) => s.step)).toEqual([13, 15]);
  });

  it('FX: beat roll loops the slice from its anchor, the same for every peer', () => {
    const p = pattern(Array.from({ length: 16 }, (_, i) => hit(0, i, { vel: i + 1 })));
    // 1/16 slice (100 %) anchored at step 5: every step plays step 5.
    const got = strikes(p, { fx1Type: 'beatRoll', fx1Amount: 100, fx1At: 5, fx2Amount: 0 }, 5, 12).map((s) => s.velocity);
    expect(new Set(got)).toEqual(new Set([6]));
    // A half-bar slice (25 %) touched on step 9: its slice, steps 8 … 15, loops from the touch on.
    const half = strikes(p, { fx1Type: 'beatRoll', fx1Amount: 25, fx1At: 9, fx2Amount: 0 }, 9, 25).map((s) => s.velocity - 1);
    expect(half).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('FX: skip draws, stutter repeats inside the step', () => {
    const p = pattern([hit(0, 0)]);
    const skipped = strikes(p, { fx1Type: 'skip', fx1Amount: 50 }, 0, 16000).length;
    expect(skipped / 1000).toBeGreaterThan(0.45);
    expect(skipped / 1000).toBeLessThan(0.55);
    expect(strikes(p, { fx1Type: 'stutter', fx1Amount: 100 }, 0, 1).length).toBe(8);
  });

  it('strikes filtered to a span are exactly the step\'s strikes that land in it, whatever the span', () => {
    let seed = 11;
    const random = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 0) / 4294967296);
    const hits: DrumHit[] = [];
    for (let v = 0; v < 8; v += 1) for (let s = 0; s < 16; s += 1) {
      if (random() < 0.5) hits.push(hit(v, s, { vel: 1 + Math.floor(random() * 126), chance: random() < 0.3 ? 50 : 100, ratchet: 1 + Math.floor(random() * 4), offset: Math.round(random() * 100 - 50) }));
    }
    const p = pattern(hits);
    for (const values of [
      {}, { swing: 70, human: 60 }, { fx1Type: 'stutter', fx1Amount: 70 }, { fx2Type: 'skip', fx2Amount: 40 },
      { euclid: 'on', euclidVoice: 2, euclidHits: 7, euclidMutate: 80, human: 30 },
    ] as ParamValues[]) {
      const params = drumParams(values);
      const program = drumProgram(p, params.pads);
      for (let n = 0; n < 200; n += 1) {
        const from = random() * 32;
        const to = from + random() * 2;
        const filtered = drumStrikesBetween(program, params, from, to, { seed: 3, slot: 7 });
        const all: ReturnType<typeof stepStrikes> = [];
        for (let s = Math.floor(from) - 3; s <= Math.ceil(to) + 1; s += 1) stepStrikes(program, params, s, { seed: 3, slot: 7 }, all);
        expect(filtered).toEqual(all.filter((x) => x.at >= from && x.at < to).sort((a, b) => a.at - b.at));
      }
    }
  });

  it('live Euclid plays its voice\'s row as the rhythm, leaving the others; off, the row as written', () => {
    const p = pattern([hit(0, 1), hit(1, 4)]);
    const euclid = { euclid: 'on', euclidVoice: 1, euclidHits: 4, euclidRotate: 1, euclidChance: 100, euclidMutate: 0 };
    const kick = (values: ParamValues) => strikes(p, values, 0, 16).filter((s) => s.voice === 0).map((s) => s.step);
    expect(kick(euclid)).toEqual([1, 5, 9, 13]);
    expect(strikes(p, euclid, 0, 16).filter((s) => s.voice === 1).map((s) => s.step)).toEqual([4]);
    expect(kick({ ...euclid, euclid: 'off' })).toEqual([1]);
  });

  it('live Euclid mutates anew every bar, the same on every peer', () => {
    const values = { euclid: 'on', euclidVoice: 1, euclidHits: 4, euclidMutate: 100 };
    const bars = (seed: number) => Array.from({ length: 8 }, (_, bar) =>
      strikes(pattern([]), values, bar * 16, bar * 16 + 16, seed).map((s) => s.step - bar * 16).join(','));
    expect(bars(3)).toEqual(bars(3));
    expect(new Set(bars(3)).size).toBeGreaterThan(1);
    expect(bars(3)).not.toEqual(bars(4));
  });

  it('finds the launch grid\'s boundaries from beat 0, triplets on the next 16th', () => {
    expect(nextLaunchStep(5, 1)).toBe(16);
    expect(nextLaunchStep(16, 1)).toBe(16);
    expect(nextLaunchStep(17, 4)).toBe(64);
    expect(nextLaunchStep(5.5, 0)).toBe(6);
    // 1/4T = a third of a bar's quarter: 1/12 bar = 4/3 steps → boundaries 0, 2 (1.33), 3 (2.67), 4 …
    expect(nextLaunchStep(1, 1 / 12)).toBe(2);
    expect(nextLaunchStep(3, 1 / 12)).toBe(3);
  });
});

describe('a hit\'s tune', () => {
  it('strikes the voice\'s own key and carries the tune apart', () => {
    const at = (tune: number, note = 36) => {
      const [strike] = strikes(pattern([[0, 0, 100, 100, 1, 0, tune]]), { [voiceKey('note', 0)]: note }, 0, 1);
      return [strike.key, strike.tune];
    };
    expect(at(5)).toEqual([36, 5]);
    expect(at(-3)).toEqual([36, -3]);
    expect(at(10, 125)).toEqual([125, 10]);
    expect(strikes(pattern([hit(0, 0)]), {}, 0, 1)[0].tune).toBe(0);
  });

  it('leaves the key to Transpose alone: the tune is never folded into it', () => {
    const [strike] = strikes(pattern([[0, 0, 100, 100, 1, 0, 7]]), { fx1Type: 'transpose', fx1Amount: 100, note01: 40 }, 0, 1);
    expect([strike.key, strike.tune]).toEqual([52, 7]);
  });

  it('moves the key by it where no kit plays, folded into the keys', () => {
    expect(tunedPitch(36, 5)).toBe(41);
    expect(tunedPitch(36, -3)).toBe(33);
    expect(tunedPitch(125, 10)).toBe(123);
    expect(tunedPitch(4, -10)).toBe(6);
    expect(tunedPitch(60, 0)).toBe(60);
  });

  it('is stored only when it has one, within ±48', () => {
    const p = normalizeDrumPattern(pattern([[0, 0, 100, 100, 1, 0, 0], [1, 0, 100, 100, 1, 0, 99]]));
    expect(p.beats[0].hits).toEqual([[0, 0, 100, 100, 1, 0], [1, 0, 100, 100, 1, 0, 48]]);
  });
});

describe('Beat roll', () => {
  it('repeats a slice of the roll rate from the step it went on', () => {
    const p = pattern([0, 1, 2, 3, 4, 5, 6, 7].map((s) => hit(s, s)));
    const voicesAt = (from: number, to: number) => strikes(p, { beatRoll: 'on', beatRollAt: 4, rollRate: 1 }, from, to).map((x) => x.voice);
    // 1/8 = two steps: from step 4, the slice 4–5 again and again.
    expect(voicesAt(4, 10)).toEqual([4, 5, 4, 5, 4, 5]);
    expect(strikes(p, { rollRate: 1 }, 4, 8).map((x) => x.voice)).toEqual([4, 5, 6, 7]);
  });
});

describe('the mutes and latches', () => {
  it('are switches a toggle can flip, and older racks\' 1 still mutes', () => {
    expect(drumParams({ [voiceKey('mute', 2)]: 'on', [voiceKey('mute', 3)]: 1 }).mutes.slice(0, 5)).toEqual([false, false, true, true, false]);
  });

  it('stores the first racks\' 0 / 1 mutes as the switches they are', () => {
    expect(restingDrumParams({ mute01: 1, mute02: 0, mute03: 'on', swing: 60 })).toEqual({ mute01: 'on', mute02: 'off', mute03: 'on', swing: 60 });
  });

  it('every mute and both latches can be flipped by a toggle', () => {
    const manifest = drumSequencerModule.manifest;
    for (const key of [voiceKey('mute', 0), voiceKey('mute', 31), 'fx1Latch', 'fx2Latch', 'roll', 'beatRoll']) expect(switchValues(manifest, key)).toEqual(['off', 'on']);
  });
});

describe('normalizeDrumPattern', () => {
  it('clamps, sorts, keeps one hit per cell, and is idempotent', () => {
    const messy = { beats: [{ bars: 3, hits: [[1, 4, 300, 120, 9, -80], [0, 2, 0, 50, 1, 0], [1, 4, 90, 100, 1, 0], [40, 1, 100, 100, 1, 0]] }] };
    const once = normalizeDrumPattern(messy);
    expect(once).toEqual({ v: 1, beats: [{ bars: 1, hits: [[0, 2, 1, 50, 1, 0], [1, 4, 90, 100, 1, 0]] }] });
    expect(normalizeDrumPattern(once)).toEqual(once);
  });

  it('keeps a beat\'s name, trimmed and cut to 12 characters, and none when it is empty', () => {
    const named = normalizeDrumPattern({ beats: [{ bars: 1, hits: [], name: '  Main groove and more ' }, { bars: 1, hits: [], name: '  ' }, { bars: 1, hits: [], name: 7 }] });
    expect(named.beats.map((b) => b.name)).toEqual(['Main groove', undefined, undefined]);
    expect(normalizeDrumPattern(named)).toEqual(named);
  });

  it('keeps at most 16 384 hits', () => {
    const beats = Array.from({ length: 2 }, () => ({ bars: 8, hits: Array.from({ length: 32 * 128 }, (_, i) => [i % 32, Math.floor(i / 32), 100, 100, 1, 0]) }));
    const big = normalizeDrumPattern({ beats: [...beats, ...beats, ...beats] });
    expect(big.beats.reduce((n, b) => n + b.hits.length, 0)).toBe(MAX_DRUM_HITS);
  });
});

describe('the rack', () => {
  it('keeps a pattern through normalizeRack, absent stays absent, and refuses one past 16 384 hits', async () => {
    const { normalizeRack, validateRack, RACK_ERRORS } = await import('../../../../src/rack');
    const { makeRack } = await import('../../../rack/fixtures');
    const rack = normalizeRack(makeRack())!;
    const slot = { slotId: 'd', moduleId: 'ps.drumSequencer', moduleVersion: '1.0.0', params: {}, pattern: { v: 1, beats: Array.from({ length: 32 }, () => ({ bars: 8, hits: [[0, 0, 100, 100, 1, 0]] })) } };
    rack.bodies.world.dimensions[0].sound.rack.unshift(slot as never);
    const saved = normalizeRack(JSON.parse(JSON.stringify(rack)))!;
    expect((saved.bodies.world.dimensions[0].sound.rack[0].pattern as { beats: unknown[] } | undefined)?.beats).toHaveLength(32);
    expect(saved.bodies.world.dimensions[0].sound.rack[1].pattern).toBeUndefined();
    const big = { v: 1 as const, beats: [{ bars: 8 as const, hits: Array.from({ length: MAX_DRUM_HITS + 1 }, (): DrumHit => [0, 0, 100, 100, 1, 0]) }] };
    saved.bodies.world.dimensions[0].sound.rack[0].pattern = big;
    expect(validateRack(saved).errors.map((e) => e.code)).toContain(RACK_ERRORS.DRUM_PATTERN_TOO_BIG);
  });
});

describe('DrumPlayer', () => {
  it('strikes a hit on a block\'s edge once, inside a loop too (its end is its start, after the wrap)', () => {
    // 120 BPM: a step is 6 000 frames, so the beats fall on block edges (every 375 blocks of 128).
    const player = new DrumPlayer();
    player.receive(transport({ loop: { start: 0, end: 4 } }));
    player.setDrums(setup(pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)])), 0);
    const frames = ons(run(player, 3 * 16 * 6000)).map((o) => o.frame / 6000);
    expect(frames).toEqual([0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44]);
  });

  it('strikes on exact samples: 6 000 apart at 120 BPM, swing 75 % moves odd steps by 3 000', () => {
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(pattern([hit(0, 0), hit(0, 1), hit(0, 2)])), 0);
    expect(ons(run(player, 18000)).map((o) => o.frame)).toEqual([0, 6000, 12000]);
    const swung = new DrumPlayer();
    swung.receive(transport());
    swung.setDrums(setup(pattern([hit(0, 0), hit(0, 1), hit(0, 2)]), { swing: 75 }), 0);
    expect(ons(run(swung, 18000)).map((o) => o.frame)).toEqual([0, 9000, 12000]);
  });

  it('lands every step once at a fractional tempo', () => {
    const player = new DrumPlayer();
    const beatsPerSec = 2.0085;
    player.receive(transport({ beatsPerSec, tempoBpm: beatsPerSec * 60 }));
    player.setDrums(setup(pattern(Array.from({ length: 8 }, (_, i) => hit(0, i * 2)))), 0);
    const frames = ons(run(player, SR * 30)).map((o) => o.frame);
    const perStep = SR / beatsPerSec / 4;
    frames.forEach((frame, n) => expect(Math.abs(frame - n * 2 * perStep)).toBeLessThanOrEqual(0.5));
    expect(frames.length).toBe(Math.floor((SR * 30) / (2 * perStep)) + 1);
  });

  it('matches the model frame by frame over 8 bars (offset, ratchet, swing, human, both FX)', () => {
    const p = normalizeDrumPattern({ beats: [{ bars: 2, hits: Array.from({ length: 120 }, (_, i) => [i % 8, (i * 7) % 32, 30 + (i % 90), i % 3 ? 100 : 60, 1 + (i % 4), ((i * 13) % 101) - 50]) }] });
    const values = { swing: 62, human: 40, fx1Type: 'skip', fx1Amount: 20, fx2Type: 'velocity', fx2Amount: 30 };
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(p, values, 9), 0);
    const got = ons(run(player, 8 * 16 * 6000)).map((o) => [o.frame, o.pitch, Math.round(o.velocity * 127)]);
    const want = strikes(p, values, 0, 8 * 16, 9).map((s) => [Math.round(s.at * 6000), s.key, s.velocity]).sort((a, b) => a[0] - b[0]);
    expect(got).toEqual(want);
  });

  it('matches the model frame by frame with tunes in the pattern: each strike its key and its tune', () => {
    const p = normalizeDrumPattern({ beats: [{ bars: 2, hits: Array.from({ length: 120 }, (_, i) => [i % 8, (i * 7) % 32, 30 + (i % 90), 100, 1 + (i % 3), ((i * 13) % 101) - 50, (i % 25) - 12]) }] });
    const values = { swing: 58, human: 25, fx1Type: 'transpose', fx1Amount: 50 };
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(p, values, 9), 0);
    const got = ons(run(player, 8 * 16 * 6000)).map((o) => [o.frame, o.pitch, o.tune, Math.round(o.velocity * 127)]);
    const want = strikes(p, values, 0, 8 * 16, 9).map((s) => [Math.round(s.at * 6000), s.key, s.tune, s.velocity]).sort((a, b) => a[0] - b[0]);
    expect(got).toEqual(want);
    // The tunes really are in play, and never in the key: every strike is on one of the eight voices' keys.
    expect(got.some((o) => o[2] !== 0)).toBe(true);
    expect(new Set(got.map((o) => o[1])).size).toBeLessThanOrEqual(8);
  });

  it('repeats a held live note with its tune (Roll)', () => {
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(pattern([]), { roll: 'on', rollRate: '1/16' }), 0);
    player.liveOn('pad', 38, 0.8, 7);
    const rolled = ons(run(player, 4 * 6000));
    expect(rolled.length).toBeGreaterThan(2);
    rolled.forEach((o) => expect([o.pitch, o.tune]).toEqual([38, 7]));
  });

  it('strikes a −50 % offset half a step early: before the bar, across a loop wrap', () => {
    const p = pattern([hit(0, 0, { offset: -50 })]);
    const player = new DrumPlayer();
    player.receive(transport({ loop: { start: 0, end: 4 } }));
    player.setDrums(setup(p), 0);
    // Step 0 itself starts the transport: no partial first hit. Each wrap (bar 1, 2 …) strikes half a step before it.
    expect(ons(run(player, 96000 + 6000)).map((o) => o.frame)).toEqual([93000]);
    const seek = new DrumPlayer();
    seek.receive(transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 3.8 }));
    seek.setDrums(setup(p), 0);
    // From 15.2 steps: step 16 strikes at 15.5, 0.3 of a step on.
    expect(ons(run(seek, 6000)).map((o) => o.frame)).toEqual([1800]);
  });

  it('starts on a whole step: Play mid-step never plays that step', () => {
    const player = new DrumPlayer();
    player.receive(transport({ secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.1 }));
    player.setDrums(setup(pattern([hit(0, 0), hit(0, 1)])), 0);
    // From step 0.4: step 1, 0.6 of a step on.
    expect(ons(run(player, 6000)).map((o) => o.frame)).toEqual([3600]);
  });

  it('latches mutes on the launch grid\'s next boundary; stopped, at once', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 6); // to step 6
    player.setValues({ mute01: 'on' });
    const ops = run(player, 6000 * 26, 6000 * 6);
    // Steps 8 and 12 still play (before the boundary at 16); bar 2 is muted.
    expect(ons(ops).map((o) => o.frame / 6000)).toEqual([8, 12]);
    const stopped = new DrumPlayer();
    stopped.receive(transport({ running: false }));
    stopped.setDrums(setup(p), 0);
    stopped.setValues({ mute01: 'on' });
    stopped.receive(transport({ atFrame: 128, epoch: 1 }));
    expect(ons(run(stopped, 6000 * 16)).length).toBe(0);
  });

  it('a mute tapped with Shift takes hold on the step it names: at once on a grid, the next bar without one', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const now = new DrumPlayer();
    now.receive(transport({ launchGridBars: 1 }));
    now.setDrums(setup(p), 0);
    run(now, 6000 * 6); // to step 6
    now.setValues({ muteAt: 6 });
    now.setValues({ mute01: 'on' });
    // No wait for the bar: steps 8 and 12 are muted already.
    expect(ons(run(now, 6000 * 26, 6000 * 6)).length).toBe(0);
    const nextBar = new DrumPlayer();
    nextBar.receive(transport({ launchGridBars: 0 }));
    nextBar.setDrums(setup(p), 0);
    run(nextBar, 6000 * 6);
    nextBar.setValues({ muteAt: 16 });
    nextBar.setValues({ mute01: 'on' });
    // With no grid a plain mute would hold from step 6: this one waits for the bar at 16.
    expect(ons(run(nextBar, 6000 * 26, 6000 * 6)).map((o) => o.frame / 6000)).toEqual([8, 12]);
  });

  it('a plain mute in the first step still waits for the grid (no anchor is not step −1)', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 3000); // half a step in
    player.setValues({ mute01: 'on' });
    expect(ons(run(player, 6000 * 26, 3000)).map((o) => o.frame / 6000)).toEqual([4, 8, 12]);
  });

  it('a Shift anchor is spent once its step is behind: a later mute waits for the grid', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 2);
    player.setValues({ muteAt: 2 });
    player.setValues({ mute02: 'on' });
    run(player, 6000 * 6, 6000 * 2); // to step 6: the anchor at 2 is behind
    player.setValues({ mute01: 'on' });
    expect(ons(run(player, 6000 * 26, 6000 * 6)).map((o) => o.frame / 6000)).toEqual([8, 12]);
  });

  it('the same Shift anchor written again after it was spent decides again', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 2);
    player.setValues({ muteAt: 2 });
    player.setValues({ mute02: 'on' });
    run(player, 6000 * 6, 6000 * 2); // the anchor at 2 is behind and spent
    // A slot sent whole carries the old anchor: no tap, so it does not come back.
    player.setDrums(setup(p, { muteAt: 2, mute02: 'on' }), 6000 * 6);
    player.setValues({ muteAt: 6 });
    player.setValues({ mute01: 'on' });
    expect(ons(run(player, 6000 * 26, 6000 * 6)).length).toBe(0);
  });

  it('an old Shift anchor says nothing of a later mute: it waits for the grid again', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p, { muteAt: 1 }), 0);
    run(player, 6000 * 6);
    player.setValues({ mute01: 'on' });
    expect(ons(run(player, 6000 * 26, 6000 * 6)).map((o) => o.frame / 6000)).toEqual([8, 12]);
  });

  it('inside a loop, a mute past the loop end applies at the wrap', () => {
    // A 4-bar loop (steps 0 … 64) on a 4-bar grid: muted at step 60, the boundary 64 is never reached.
    const p = pattern([hit(0, 0), hit(0, 8)], 1);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 4, loop: { start: 0, end: 16 } }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 60);
    player.setValues({ mute01: 'on' });
    const after = ons(run(player, 6000 * 40, 6000 * 60)).filter((o) => o.frame >= 6000 * 64);
    expect(after).toEqual([]);
  });

  it('inside a loop, a beat switch inside it holds across the wraps, and one past its end starts at the wrap', () => {
    const p = pattern([hit(0, 0)], 1, [{ bars: 1, hits: [hit(1, 0), hit(1, 8)] }]);
    const inside = new DrumPlayer();
    inside.receive(transport({ launchGridBars: 0.5, loop: { start: 0, end: 16 } }));
    inside.setDrums(setup(p), 0);
    run(inside, 6000 * 20);
    inside.setValues({ beatPrev: 1, beatPrevAt: 0, beat: 2, beatAt: 24 });
    // From step 24 on, and after every wrap (steps 0 … 23 included), the new beat: voice 1 only.
    const later = ons(run(inside, 6000 * 108, 6000 * 20)).filter((o) => o.frame >= 6000 * 24);
    expect(new Set(later.map((o) => o.pitch))).toEqual(new Set([38]));
    const past = new DrumPlayer();
    past.receive(transport({ launchGridBars: 4, loop: { start: 0, end: 16 } }));
    past.setDrums(setup(p), 0);
    run(past, 6000 * 60);
    past.setValues({ beatPrev: 1, beatPrevAt: 0, beat: 2, beatAt: 0 });
    const ops = ons(run(past, 6000 * 20, 6000 * 60));
    // Before the wrap (frame 64 steps) the old beat; from the wrap on, the new one.
    expect(ops.filter((o) => o.frame < 6000 * 64).every((o) => o.pitch === 36)).toBe(true);
    expect(ops.filter((o) => o.frame >= 6000 * 64 && o.frame < 6000 * 80).map((o) => o.pitch)).toEqual([38, 38]);
  });

  it('keeps a waiting mute\'s boundary through a second mute and through other values', () => {
    const p = pattern([hit(0, 0), hit(0, 4), hit(0, 8), hit(0, 12), hit(1, 0), hit(1, 4), hit(1, 8), hit(1, 12)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 6);
    player.setValues({ mute01: 'on' });
    player.setValues({ swing: 60 });
    run(player, 6000 * 11, 6000 * 6); // to step 17: voice 1 is muted from 16
    player.setValues({ mute02: 'on' });
    const ops = ons(run(player, 6000 * 31, 6000 * 17));
    expect(ops.filter((o) => o.pitch === 36)).toEqual([]);
    expect(ops.filter((o) => o.pitch === 38).every((o) => o.frame < 6000 * 32)).toBe(true);
  });

  it('keeps what has latched when the same slot is set up again', () => {
    const p = pattern([hit(0, 8), hit(0, 12), hit(0, 16)]);
    const player = new DrumPlayer();
    player.receive(transport({ launchGridBars: 1 }));
    player.setDrums(setup(p), 0);
    run(player, 6000 * 6);
    player.setValues({ mute01: 'on' });
    player.setDrums(setup(p, { mute01: 'on' }), 6000 * 6);
    // Still waiting for the bar: steps 8 and 12 play, 16 is muted.
    expect(ons(run(player, 6000 * 12, 6000 * 6)).map((o) => o.frame / 6000)).toEqual([8, 12]);
  });

  it('rolls a held live note on every 1/16 while playing, and only then', () => {
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(pattern([]), { roll: 'on', rollRate: '1/16' }), 0);
    player.liveOn('k', 50, 0.8);
    const got = ons(run(player, 6000 * 4)).filter((o) => o.frame < 24000);
    expect(got.map((o) => o.frame)).toEqual([0, 6000, 12000, 18000]);
    expect(got.every((o) => o.pitch === 50)).toBe(true);
    player.liveOff('k');
    expect(ons(run(player, 6000 * 4, 24064)).length).toBe(0);
    const stopped = new DrumPlayer();
    stopped.receive(transport({ running: false }));
    stopped.setDrums(setup(pattern([]), { roll: 'on' }), 0);
    stopped.liveOn('k', 50, 0.8);
    expect(ons(run(stopped, 6000 * 4)).length).toBe(0);
  });

  it('ends its notes on stop, on a seek and on power off; strikes nothing while off', () => {
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(DEFAULT_PATTERN), 0);
    run(player, 6000);
    player.receive(transport({ running: false, epoch: 1, atFrame: 6016, secondsOrigin: 0, sharedSeconds: false, positionBeats: 0.25 }));
    expect(run(player, 6000, 6016).some((o) => o.op === 'release')).toBe(true);
    const on = new DrumPlayer();
    on.receive(transport());
    on.setDrums(setup(DEFAULT_PATTERN), 0);
    expect(on.setBypass(true, 10)).toEqual([{ op: 'release', frame: 10 }]);
    expect(ons(run(on, 96000)).length).toBe(0);
  });

  it('rolls the beat from where a toggle switched Beat roll on (no anchor came with it)', () => {
    const player = new DrumPlayer();
    const p = pattern(Array.from({ length: 16 }, (_, s) => hit(0, s, { vel: s + 1 })));
    player.setDrums(setup(p, { rollRate: 0 }), 0);
    const STEP = 3200;
    player.receive(transport({ beatsPerSec: 3.75, tempoBpm: 225 }));
    let at = 0;
    const steps = (n: number) => {
      const played = ons(run(player, n * STEP, at)).map((o) => Math.round(o.velocity * 127) - 1);
      at += n * STEP;
      return played;
    };
    expect(steps(6)).toEqual([0, 1, 2, 3, 4, 5]);
    // A toggle switches it on at step 6 (no beatRollAt): the 1/4 slice from step 6, 4 steps long.
    player.setValues({ beatRoll: 'on' });
    expect(steps(8)).toEqual([4, 5, 6, 7, 4, 5, 6, 7]);
    player.setValues({ beatRoll: 'off' });
    expect(steps(2)).toEqual([14, 15]);
  });

  it('anchors a strip an axis raises off zero where it rose; a hand\'s anchor holds', () => {
    const player = new DrumPlayer();
    // One hit per step for voice 0, velocity = step + 1, so the step played reads off the velocity.
    const p = pattern(Array.from({ length: 16 }, (_, s) => hit(0, s, { vel: s + 1 })));
    player.setDrums(setup(p, { fx1Type: 'beatRoll', fx1Amount: 0 }), 0);
    // 225 BPM: a step is 3 200 frames, 25 blocks.
    const STEP = 3200;
    player.receive(transport({ beatsPerSec: 3.75, tempoBpm: 225 }));
    let at = 0;
    const steps = (n: number) => {
      const played = ons(run(player, n * STEP, at)).map((o) => Math.round(o.velocity * 127) - 1);
      at += n * STEP;
      return played;
    };
    expect(steps(6)).toEqual([0, 1, 2, 3, 4, 5]);
    // An axis raises Beat roll to its 1/4 slice (amount 0.5) on step 6: the slice 4 … 7 loops from its start.
    player.setValues({ fx1Amount: 50 });
    expect(steps(8)).toEqual([4, 5, 6, 7, 4, 5, 6, 7]);
    // A re-send of every value keeps the latch; a hand's anchor replaces it.
    player.setValues({ fx1Type: 'beatRoll', fx1Amount: 50, fx1At: 0 });
    expect(steps(2)).toEqual([4, 5]);
    player.setValues({ fx1Amount: 50, fx1At: 16 });
    expect(steps(2)).toEqual([0, 1]);
  });

  it('reads back the step playing and the voices struck', () => {
    const player = new DrumPlayer();
    player.receive(transport());
    player.setDrums(setup(DEFAULT_PATTERN), 0);
    const first = player.block(0, BLOCK, SR).reading!;
    expect(first.step).toBe(0);
    expect(first.hits).toEqual([[0, 0]]);
    expect(player.block(BLOCK, BLOCK, SR).reading).toBeNull();
  });
});
