/**
 * @file src/audio/modules/automationPlayer.ts
 * @description A voice's automation: drawn or recorded moves of each dimension's X / Y / Z axes and
 * its toggles, over the transport's beat. The piano roll's Envelopes tab edits it; a track timeline
 * can later, with the same lanes.
 *
 * It is play state, like the axes it moves: never in the rack, kept for the session.
 *
 * - **Playing:** each frame while the transport runs, every lane's value at the beat is written to
 *   its axis or toggle, as one more source moving it (the LFO, MIDI, a sensor…), at a priority below
 *   a hand, so whatever is mapped follows. A lane that loops with the surface (`linked`) reads the
 *   beat folded into the clip's loop, as the clip plays it; one with its own length repeats that.
 * - **Rec:** armed on a dimension, it records a take of a performance: every axis or toggle of it a
 *   hand moves (any number at once) takes what the control does while the hand moves it, one point
 *   per 1/32 for an axis and one per flip for a toggle, replacing what it passes over. A hand that
 *   rests lets go (touch): the lane plays again from there, what was recorded stays. A control
 *   nobody moves keeps playing its lane.
 *
 * The curve is the shared clock's (`clock/curves`), the one the editor draws.
 */
import { CURVE_BEND_LIMIT, recordSpan, sampleKeyframes, type Keyframe } from 'entangled-worlds-orbiters-shared/clock/curves';

/** What a lane drives: `axis:x` … or `toggle:<line>:<axis>`. */
export type AutomationAddress = `axis:${'x' | 'y' | 'z'}` | `toggle:${number}:${'x' | 'y' | 'z'}`;

/** One lane, as the editor holds it: keyframes in beats, value 0 … 1. */
export interface AutomationLane {
  keyframes: Keyframe[];
  shape: 'line' | 'step';
  /** Loops with the clip's loop (true) or on its own `lengthBeats`. */
  linked: boolean;
  lengthBeats?: number;
}

export interface AutomationPlayerHost {
  /**
   * A dimension's beat now, and whether the transport runs; null with no engine. A dimension that
   * plays the track counts the track's own beats; one that plays notes, the voice's. `at` is where a
   * linked lane is: the playing clip's place in its loop, counted from its launch as the clip plays
   * it (the track's own beat over a track). `heard`: as heard (the output's latency earlier), where
   * the playhead is drawn, so a take lands under it.
   */
  beat(dimensionId: string, heard?: boolean): { beats: number; running: boolean; at?: number } | null;
  /** The loop a linked lane follows, in beats: the dimension's clip loop, or the track's. */
  loopOf(dimensionId: string): { loopStart: number; loopLength: number };
  /** Move an axis (0 … 1) or a toggle (0 or 1). */
  write(dimensionId: string, address: AutomationAddress, value: number): void;
  /** Where an axis (0 … 1) or a toggle (0 or 1) stands now; null when unknown. */
  read(dimensionId: string, address: AutomationAddress): number | null;
  /**
   * Did a hand move this control since the last time this was asked (a pointer, a key, MIDI — not a
   * modulation such as the LFO, a sensor, a Star axis, nor a lane)? Asking clears it.
   */
  moved(dimensionId: string, address: AutomationAddress): boolean;
  /** Something changed that an editor shows (a lane recorded into). */
  changed(): void;
}

/** The most a take follows the playhead in one frame, in beats; further is a jump, not a span. */
const MAX_FRAME_STEP = 1;
/** One point per 1/32 note while recording an axis. */
const RECORD_SPACING = 0.125;
/** A control still this long lets go of the take (touch): its lane plays again from there. */
const TOUCH_RELEASE_MS = 400;
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export const isToggleAddress = (address: AutomationAddress): boolean => address.startsWith('toggle:');

const ADDRESS = /^(axis:[xyz]|toggle:\d{1,2}:[xyz])$/;
/** Is this something a lane can drive? */
export const isAutomationAddress = (value: unknown): value is AutomationAddress => typeof value === 'string' && ADDRESS.test(value);

/** The points a lane keeps at most: 64 bars recorded at one per 1/32. */
export const MAX_LANE_POINTS = 2048;
/** The longest a lane of its own length repeats over, in beats. */
const MAX_LANE_BEATS = 1024;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * A lane from elsewhere (a room peer, a snapshot), as this player keeps it: points with a finite time
 * of 0 or later and a value of 0 … 1, a bend in its range, at most {@link MAX_LANE_POINTS} of them.
 * Null when there is no lane to make of it.
 */
export function fitLane(raw: unknown): AutomationLane | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const given = raw as Record<string, unknown>;
  if (!Array.isArray(given.keyframes)) return null;
  const keyframes: Keyframe[] = [];
  for (const point of given.keyframes) {
    if (keyframes.length >= MAX_LANE_POINTS) break;
    if (!point || typeof point !== 'object') continue;
    const { t, value, curve } = point as Record<string, unknown>;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || typeof value !== 'number' || !Number.isFinite(value)) continue;
    const fitted: Keyframe = { t, value: clamp(value, 0, 1) };
    if (typeof curve === 'number' && Number.isFinite(curve) && curve !== 0) fitted.curve = clamp(curve, -CURVE_BEND_LIMIT, CURVE_BEND_LIMIT);
    keyframes.push(fitted);
  }
  const lane: AutomationLane = { keyframes, shape: given.shape === 'step' ? 'step' : 'line', linked: given.linked !== false };
  if (typeof given.lengthBeats === 'number' && Number.isFinite(given.lengthBeats)) lane.lengthBeats = clamp(given.lengthBeats, 0.25, MAX_LANE_BEATS);
  return lane;
}

/** The lane's own time key at transport beat `beats` (`at`: where a linked lane is, when the host knows). */
export function laneKey(lane: AutomationLane, beats: number, loop: { loopStart: number; loopLength: number }, at?: number): { key: number; loopEnd: number | null } {
  if (!lane.linked) {
    const own = Math.max(0.25, lane.lengthBeats ?? 6);
    return { key: ((beats % own) + own) % own, loopEnd: own };
  }
  const end = loop.loopStart + loop.loopLength;
  if (at !== undefined) return { key: at, loopEnd: end };
  const key = beats < end || !(loop.loopLength > 0) ? beats : loop.loopStart + ((beats - end) % loop.loopLength);
  return { key, loopEnd: end };
}

/** A lane's value at transport beat `beats` (NaN: an empty lane writes nothing). */
export function laneValue(lane: AutomationLane, beats: number, loop: { loopStart: number; loopLength: number }, binary: boolean, at?: number): number {
  const v = sampleKeyframes(lane.keyframes, laneKey(lane, beats, loop, at).key, { shape: binary ? 'step' : lane.shape });
  return binary && !Number.isNaN(v) ? (v >= 0.5 ? 1 : 0) : v;
}

/** Every control a lane can drive on a dimension: its three axes and its first line of toggles. */
export const AUTOMATION_ADDRESSES: readonly AutomationAddress[] = [
  'axis:x', 'axis:y', 'axis:z', 'toggle:0:x', 'toggle:0:y', 'toggle:0:z',
];

/** A recorded point's time and value, rounded: a few bytes on the wire, nothing audible. */
const round = (v: number) => Math.round(v * 10000) / 10000;
/** How far a point may sit off the line between its neighbours and still be dropped (of 0 … 1). */
const FLAT = 0.002;

/**
 * A lane made small enough to travel and to keep: points rounded, the ones on the line between their
 * neighbours dropped, and past {@link MAX_LANE_POINTS} evenly thinned (the first and last kept). A
 * recorded take is compacted when it ends, so the player who recorded it and every peer keep the same.
 */
export function compactLane(lane: AutomationLane): AutomationLane {
  const points = lane.keyframes.map((k) => ({ ...k, t: round(k.t), value: round(k.value) }));
  const kept: Keyframe[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const a = kept[kept.length - 1];
    const b = points[i];
    const c = points[i + 1];
    if (a && c && !b.curve && lane.shape === 'line' && c.t > a.t) {
      const onLine = a.value + ((c.value - a.value) * (b.t - a.t)) / (c.t - a.t);
      if (Math.abs(onLine - b.value) <= FLAT) continue;
    } else if (a && c && lane.shape === 'step' && a.value === b.value) continue;
    kept.push(b);
  }
  if (kept.length <= MAX_LANE_POINTS) return { ...lane, keyframes: kept };
  const step = (kept.length - 1) / (MAX_LANE_POINTS - 1);
  return { ...lane, keyframes: Array.from({ length: MAX_LANE_POINTS }, (_, i) => kept[Math.round(i * step)]) };
}

export function createAutomationPlayer(host: AutomationPlayerHost) {
  const lanes = new Map<string, Map<AutomationAddress, AutomationLane>>();
  /** The dimension Rec is armed on: every control of it a hand moves is recorded. */
  let armed: { dimensionId: string } | null = null;
  /** The controls of the take a hand has moved, each recording from its first move to the take's end. */
  const takes = new Map<AutomationAddress, { from: number | null; lastWritten: number | null; touching: boolean; movedAt: number }>();
  /** What each lane last wrote, so an unchanged value writes nothing. */
  const written = new Map<string, number>();

  const sorted = (lane: AutomationLane): AutomationLane => ({ ...lane, keyframes: lane.keyframes.slice().sort((a, b) => a.t - b.t) });
  const recordingInto = (dimensionId: string, address: AutomationAddress) => armed?.dimensionId === dimensionId && takes.get(address)?.touching === true;

  /** A control of the armed dimension a hand moved joins the take. */
  function watch(dimensionId: string): void {
    for (const address of AUTOMATION_ADDRESSES) {
      if (!host.moved(dimensionId, address)) continue;
      const take = takes.get(address);
      if (take) {
        if (!take.touching) host.changed();
        take.touching = true;
        take.movedAt = nowMs();
      } else {
        takes.set(address, { from: null, lastWritten: null, touching: true, movedAt: nowMs() });
        host.changed();
      }
    }
    // A hand that rests lets go: the lane plays on from what was recorded.
    const now = nowMs();
    for (const take of takes.values()) {
      if (!take.touching || now - take.movedAt < TOUCH_RELEASE_MS) continue;
      take.touching = false;
      take.from = null;
      take.lastWritten = null;
      host.changed();
    }
  }

  function record(dimensionId: string, address: AutomationAddress, take: { from: number | null; lastWritten: number | null }, beats: number, at: number | undefined): void {
    const value = host.read(dimensionId, address);
    const of = lanes.get(dimensionId) ?? new Map<AutomationAddress, AutomationLane>();
    const lane = of.get(address) ?? { keyframes: [], shape: isToggleAddress(address) ? 'step' : 'line', linked: true, lengthBeats: 6 };
    const { key, loopEnd } = laneKey(lane, beats, host.loopOf(dimensionId), at);
    if (value == null) return;
    if (take.from == null) {
      take.from = key;
      return;
    }
    const toggle = isToggleAddress(address);
    // A toggle writes a point only when it flips; an axis one per 1/32.
    const before = sampleKeyframes(lane.keyframes, key, { shape: 'step' });
    const spacing = toggle ? (before === value ? Infinity : 0) : RECORD_SPACING;
    const start = lane.linked ? host.loopOf(dimensionId).loopStart : 0;
    const loop = loopEnd == null ? null : { start, length: loopEnd - start };
    // How far the playhead went since the last frame, round the loop when it wrapped. A jump (a seek,
    // a launch, a stalled frame, a clip played from past its loop into it) or a step back that is no wrap (a track's playhead reads a hair
    // earlier now and then) starts the take again where the playhead is: a span over it would write
    // the whole loop over what was recorded.
    const step = key >= take.from ? key - take.from : loop ? loop.start + loop.length - take.from + (key - loop.start) : Infinity;
    if (!(step >= 0 && step <= MAX_FRAME_STEP) || (key < take.from && take.from - key < (loop?.length ?? Infinity) / 2)) {
      take.from = key;
      take.lastWritten = null;
      return;
    }
    const next = recordSpan(lane.keyframes, take.from, key, value, { spacing, lastWritten: toggle ? null : take.lastWritten, loop });
    take.from = key;
    if (!toggle) take.lastWritten = next.written;
    of.set(address, { ...lane, keyframes: next.keyframes });
    lanes.set(dimensionId, of);
    host.changed();
  }

  return {
    lanes(dimensionId: string): ReadonlyMap<AutomationAddress, AutomationLane> {
      return lanes.get(dimensionId) ?? new Map();
    },
    setLane(dimensionId: string, address: AutomationAddress, lane: AutomationLane | null): void {
      const of = lanes.get(dimensionId) ?? new Map<AutomationAddress, AutomationLane>();
      if (lane) of.set(address, sorted(lane));
      else of.delete(address);
      if (of.size) lanes.set(dimensionId, of);
      else lanes.delete(dimensionId);
      written.delete(`${dimensionId}|${address}`);
    },
    armed: () => armed,
    /** The controls the take is writing now. */
    recording: (): AutomationAddress[] => [...takes].filter(([, take]) => take.touching).map(([address]) => address),
    /** Every control the take has written, touching now or not. */
    taken: (): AutomationAddress[] => [...takes.keys()],
    /** Arm Rec on a dimension (null disarms, and the take ends). */
    arm(next: { dimensionId: string } | null): void {
      armed = next;
      takes.clear();
    },
    /** Is a hand writing this lane now (it plays nothing meanwhile)? */
    recordingInto,
    /**
     * Has the take written this lane (a hand on it now, or before it rested)? A write from elsewhere
     * must not land on it until the take ends.
     */
    inTake: (dimensionId: string, address: AutomationAddress): boolean => armed?.dimensionId === dimensionId && takes.has(address),
    /** True while there is anything to do each frame. */
    active: (): boolean => lanes.size > 0 || armed !== null,
    /** One frame: see what a hand moved since the last, play every lane not being recorded, record the take. */
    tick(): void {
      // Before the lanes write this frame: a control that isn't where its lane put it was moved by a hand.
      const take = armed ? host.beat(armed.dimensionId, true) : null;
      if (armed && take?.running) watch(armed.dimensionId);
      for (const [dimensionId, of] of lanes) {
        const now = host.beat(dimensionId);
        if (!now?.running) continue;
        const loop = host.loopOf(dimensionId);
        for (const [address, lane] of of) {
          if (recordingInto(dimensionId, address)) continue;
          const value = laneValue(lane, now.beats, loop, isToggleAddress(address), now.at);
          if (Number.isNaN(value)) continue;
          const id = `${dimensionId}|${address}`;
          if (written.get(id) === value) continue;
          written.set(id, value);
          host.write(dimensionId, address, value);
        }
      }
      if (!armed) return;
      if (!take?.running) {
        takes.forEach((recorded) => { recorded.from = null; });
        return;
      }
      const { dimensionId } = armed;
      takes.forEach((recorded, address) => { if (recorded.touching) record(dimensionId, address, recorded, take.beats, take.at); });
    },
    dispose(): void {
      lanes.clear();
      armed = null;
      takes.clear();
    },
  };
}

export type AutomationPlayer = ReturnType<typeof createAutomationPlayer>;
