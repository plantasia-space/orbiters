import { describe, it, expect, vi } from 'vitest';

import {
  MAX_LANE_POINTS, compactLane, createAutomationPlayer, laneKey, laneValue, type AutomationAddress, type AutomationLane,
} from '../../../src/audio/modules/automationPlayer';

const LOOP = { loopStart: 0, loopLength: 4 };

function host(start = { beats: 0, running: true }) {
  const now = { ...start };
  const values = new Map<string, number>();
  const writes: [string, AutomationAddress, number][] = [];
  const hands = new Set<string>();
  let changes = 0;
  return {
    /** A hand moves a control (a modulation just sets `values`). */
    hand: (dimensionId: string, address: AutomationAddress, value: number) => {
      values.set(`${dimensionId}|${address}`, value);
      hands.add(`${dimensionId}|${address}`);
    },
    moved: (dimensionId: string, address: AutomationAddress) => hands.delete(`${dimensionId}|${address}`),
    now,
    values,
    writes,
    changes: () => changes,
    beat: () => now,
    loopOf: () => LOOP,
    write: (dimensionId: string, address: AutomationAddress, value: number) => {
      writes.push([dimensionId, address, value]);
      values.set(`${dimensionId}|${address}`, value);
    },
    read: (dimensionId: string, address: AutomationAddress) => values.get(`${dimensionId}|${address}`) ?? null,
    changed: () => { changes += 1; },
  };
}

const lane = (patch: Partial<AutomationLane> = {}): AutomationLane => ({ keyframes: [{ t: 0, value: 0 }, { t: 2, value: 1 }], shape: 'line', linked: true, ...patch });

describe('lane keys', () => {
  it('folds the beat into the clip loop when linked, and into its own length when not', () => {
    expect(laneKey(lane(), 5, LOOP).key).toBe(1);
    expect(laneKey(lane({ linked: false, lengthBeats: 3 }), 7, LOOP).key).toBe(1);
    expect(laneValue(lane(), 5, LOOP, false)).toBe(0.5);
    expect(laneValue(lane({ keyframes: [{ t: 0, value: 0.2 }, { t: 1, value: 0.9 }] }), 0.5, LOOP, true)).toBe(0);
  });
});

describe('the automation player', () => {
  it('plays a lane into its axis while the transport runs, writing only changes', () => {
    const h = host({ beats: 1, running: true });
    const player = createAutomationPlayer(h);
    player.setLane('EW::I', 'axis:x', lane());
    player.tick();
    player.tick();
    expect(h.writes).toEqual([['EW::I', 'axis:x', 0.5]]);
    h.now.running = false;
    h.now.beats = 2;
    player.tick();
    expect(h.writes).toHaveLength(1);
  });

  it('plays a toggle lane as on and off', () => {
    const h = host({ beats: 1.5, running: true });
    const player = createAutomationPlayer(h);
    player.setLane('EW::I', 'toggle:0:y', { keyframes: [{ t: 0, value: 0 }, { t: 1, value: 1 }], shape: 'line', linked: true });
    player.tick();
    expect(h.writes).toEqual([['EW::I', 'toggle:0:y', 1]]);
  });

  it('records a take of every control a hand moves, several at once; a control left alone keeps playing', () => {
    const h = host({ beats: 0, running: true });
    const player = createAutomationPlayer(h);
    const y = lane({ keyframes: [{ t: 0, value: 0.4 }, { t: 4, value: 0.4 }] });
    player.setLane('EW::I', 'axis:x', lane());
    player.setLane('EW::I', 'axis:y', y);
    h.values.set('EW::I|axis:z', 0.2);
    player.arm({ dimensionId: 'EW::I' });
    player.tick();
    expect(player.recording()).toEqual([]);
    // A hand on X and Z (Z had no lane): both join the take. Y moved by a modulation does not.
    h.hand('EW::I', 'axis:x', 0.7);
    h.hand('EW::I', 'axis:z', 0.9);
    for (const beats of [0.2, 0.4, 0.6, 1.2, 1.4]) {
      h.now.beats = beats;
      player.tick();
    }
    expect(player.recording().sort()).toEqual(['axis:x', 'axis:z']);
    const x = player.lanes('EW::I').get('axis:x')!.keyframes;
    expect(x.filter((k) => k.value === 0.7).length).toBeGreaterThanOrEqual(3);
    expect(x.some((k) => k.t === 2)).toBe(true); // ahead of the recording: kept
    expect(player.lanes('EW::I').get('axis:z')!.keyframes.every((k) => k.value === 0.9)).toBe(true);
    expect(player.lanes('EW::I').get('axis:y')).toEqual(y);
    // X and Z are not played back while they record; Y is.
    expect(h.writes.filter(([, address]) => address !== 'axis:y').length).toBe(1); // X's one write before the hand
    expect(h.writes.some(([, address]) => address === 'axis:y')).toBe(true);
    player.arm(null);
    expect(player.recording()).toEqual([]);
  });

  it('lets go of a control the hand rests on (touch): the lane plays what was recorded, nothing is written over', () => {
    let ms = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms);
    try {
      const h = host({ beats: 0, running: true });
      const player = createAutomationPlayer(h);
      player.setLane('EW::I', 'axis:x', lane({ keyframes: [] }));
      h.values.set('EW::I|axis:x', 0.1);
      player.arm({ dimensionId: 'EW::I' });
      h.hand('EW::I', 'axis:x', 0.8);
      for (const beats of [0.25, 0.5, 0.75, 1]) {
        h.now.beats = beats;
        player.tick();
      }
      expect(player.recording()).toEqual(['axis:x']);
      const recorded = player.lanes('EW::I').get('axis:x')!.keyframes.length;
      // The hand rests: half a second on, the control lets go and the next pass keeps the take.
      ms = 500;
      for (const beats of [1.25, 1.5, 3.9, 0.25, 0.5]) {
        h.now.beats = beats;
        player.tick();
      }
      expect(player.recording()).toEqual([]);
      expect(player.taken()).toEqual(['axis:x']);
      expect(player.lanes('EW::I').get('axis:x')!.keyframes.length).toBe(recorded);
    } finally {
      clock.mockRestore();
    }
  });

  it('a control moved by a modulation (an LFO, a Star axis) never joins the take; an empty lane does on a hand', () => {
    const h = host({ beats: 0, running: true });
    const player = createAutomationPlayer(h);
    player.setLane('EW::I', 'axis:y', lane({ keyframes: [] }));
    player.arm({ dimensionId: 'EW::I' });
    h.values.set('EW::I|axis:x', 0.3);
    player.tick();
    expect(player.recording()).toEqual([]);
    h.hand('EW::I', 'axis:y', 0.6);
    player.tick();
    expect(player.recording()).toEqual(['axis:y']);
  });

  it('compacts a take to travel: points on the line dropped, never more than the most a lane keeps', () => {
    const ramp = lane({ keyframes: Array.from({ length: 401 }, (_, i) => ({ t: i / 8, value: i / 400 })) });
    expect(compactLane(ramp).keyframes).toEqual([{ t: 0, value: 0 }, { t: 50, value: 1 }]);
    const noisy = lane({ keyframes: Array.from({ length: 6000 }, (_, i) => ({ t: i / 32, value: i % 2 ? 0.9 : 0.1 })) });
    const kept = compactLane(noisy).keyframes;
    expect(kept.length).toBe(MAX_LANE_POINTS);
    expect(kept[0].t).toBe(0);
    expect(kept[kept.length - 1].t).toBeCloseTo(noisy.keyframes[5999].t, 3);
    expect(JSON.stringify({ keyframes: kept }).length).toBeLessThan(96 * 1024);
  });

  it('stays idle with nothing to play or record', () => {
    const player = createAutomationPlayer(host());
    expect(player.active()).toBe(false);
    player.setLane('EW::I', 'axis:z', lane());
    expect(player.active()).toBe(true);
    player.setLane('EW::I', 'axis:z', null);
    expect(player.active()).toBe(false);
  });
});

describe('a lane on each clock', () => {
  it('plays each dimension from its own beat: a track dimension from the track, a notes one from the voice', () => {
    const h = host();
    const beats: Record<string, number> = { notes: 1, track: 3 };
    const player = createAutomationPlayer({ ...h, beat: (dimensionId: string) => ({ beats: beats[dimensionId], running: true }) });
    player.setLane('notes', 'axis:x', lane());
    player.setLane('track', 'axis:x', lane({ keyframes: [{ t: 0, value: 0 }, { t: 4, value: 1 }] }));
    player.tick();
    expect(h.values.get('notes|axis:x')).toBe(0.5);
    expect(h.values.get('track|axis:x')).toBe(0.75);
  });

  it('a dimension whose clock stands still writes nothing', () => {
    const h = host();
    const player = createAutomationPlayer({ ...h, beat: (dimensionId: string) => ({ beats: 1, running: dimensionId === 'notes' }) });
    player.setLane('notes', 'axis:x', lane());
    player.setLane('track', 'axis:x', lane());
    player.tick();
    expect(h.writes.map(([dimensionId]) => dimensionId)).toEqual(['notes']);
  });

  it("plays and records a linked lane where the clip is, from its launch, not at the transport's beat", () => {
    const h = host();
    // Beat 5 on the transport; the clip, launched at beat 4, is at its beat 1.
    const player = createAutomationPlayer({ ...h, beat: () => ({ beats: 5, running: true, at: 1 }) });
    player.setLane('EW::I', 'axis:x', lane());
    player.tick();
    expect(h.values.get('EW::I|axis:x')).toBe(0.5);
    expect(laneKey(lane(), 5, LOOP, 1).key).toBe(1);
  });

  it('keeps what was recorded when the playhead reads a hair earlier or jumps: no span over the loop', () => {
    let ms = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms);
    try {
      const h = host({ beats: 0, running: true });
      const player = createAutomationPlayer(h);
      const kept = [{ t: 0.5, value: 0.3 }, { t: 3.5, value: 0.3 }];
      player.setLane('EW::I', 'axis:x', lane({ keyframes: kept }));
      player.arm({ dimensionId: 'EW::I' });
      h.hand('EW::I', 'axis:x', 0.8);
      // From 2 to 2.25, a hair back to 2.24, on to 2.5; then a seek to 1 and on to 1.1.
      for (const beats of [2, 2.25, 2.24, 2.5, 1, 1.1]) {
        h.now.beats = beats;
        player.tick();
      }
      const keys = player.lanes('EW::I').get('axis:x')!.keyframes;
      expect(keys).toEqual(expect.arrayContaining(kept));
      expect(keys.every((k) => k.t <= 0.5 || k.t >= 3.5 || (k.t > 2 && k.t <= 2.5) || (k.t > 1 && k.t <= 1.1))).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  it('writes no span when a clip played from past its loop comes into it', () => {
    let ms = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms);
    try {
      const h = host({ beats: 0, running: true });
      const player = createAutomationPlayer({ ...h, beat: () => ({ beats: h.now.beats, running: true, at: h.now.beats }) });
      const kept = [{ t: 1, value: 0.3 }, { t: 3, value: 0.3 }];
      player.setLane('EW::I', 'axis:x', lane({ keyframes: kept }));
      player.arm({ dimensionId: 'EW::I' });
      h.hand('EW::I', 'axis:x', 0.8);
      // Straight from 9.5 to 10 (past the 0 … 4 loop), then into the loop at 0.
      for (const beats of [9.5, 10, 0]) {
        h.now.beats = beats;
        player.tick();
      }
      expect(player.lanes('EW::I').get('axis:x')!.keyframes).toEqual(expect.arrayContaining(kept));
    } finally {
      clock.mockRestore();
    }
  });
});
