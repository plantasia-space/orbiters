// Granular's grains, rendered inside the time-stretch worklet (overlay.ts installs this class there).
// They read the track PCM the worklet already holds, so the grains cost no second copy of the track,
// and they are mixed into the included player's output: output × (1 − mix) + grains × mix.
//
// The class is shipped to the worklet as its own source text (`toString()`), so it must stand alone:
// no imports, no module-level constants, no class-field initialisers (only `declare` fields, which emit
// nothing). Everything it needs arrives through the constructor and `setParams`.

import type { GrainSettings } from '../../../instrumentHost';

/** One grain as the visual channel hears it, posted once per block. */
export interface GrainEvent {
  time: number;
  positionSec: number;
  positionNorm: number;
  durationSec: number;
  pan: number;
  pitch: number;
  reversed: boolean;
  /** Where the reading point was when it was born (seconds of the track). */
  pointerSec: number;
}

interface Grain {
  position: number;
  increment: number;
  age: number;
  duration: number;
  attack: number;
  envelope: number;
  up: number;
  down: number;
  gainLeft: number;
  gainRight: number;
}

type Pcm = ReadonlyArray<ReadonlyArray<Float32Array>>;

export class GrainRenderer {
  declare sampleRate: number;
  declare emit: (events: GrainEvent[]) => void;
  declare params: GrainSettings;
  declare pool: number;
  declare overlapCap: number;
  declare free: Grain[];
  declare live: Grain[];
  declare liveCount: number;
  declare untilNext: number;
  declare pointerSec: number;
  declare detached: boolean;
  declare anchorSec: number;
  declare lastHold: number;
  declare lastPlayheadSec: number;
  declare lastRate: number;
  declare seed: number;
  declare mixNow: number;
  declare smoothing: number;
  declare events: GrainEvent[];

  constructor(sampleRate: number, emit: (events: GrainEvent[]) => void, pool = 20, overlapCap = 6) {
    this.sampleRate = sampleRate;
    this.emit = emit;
    this.params = {
      mix: 0, density: 12, sizeSec: 0.12, semitones: 0, shape: 0.5, hold: 0,
      position: 0.5, spraySec: 0.04, seek: 0, reverse: 0, spread: 0.3,
    };
    this.pool = pool;
    this.overlapCap = overlapCap;
    this.free = [];
    for (let i = 0; i < pool; i += 1) {
      this.free.push({ position: 0, increment: 1, age: 0, duration: 1, attack: 1, envelope: 0, up: 0, down: 0, gainLeft: 0, gainRight: 0 });
    }
    this.live = [];
    this.liveCount = 0;
    this.mixNow = 0;
    // The crossfade glides over ~30 ms, so a sweep of Dry/wet never clicks.
    this.smoothing = 1 - Math.exp(-1 / (sampleRate * 0.03));
    this.events = [];
    this.lastRate = 1;
    this.reset();
  }

  setParams(partial: Partial<GrainSettings> | null | undefined): void {
    if (!partial || typeof partial !== 'object') return;
    const params = this.params as unknown as Record<string, number>;
    for (const key of Object.keys(params)) {
      const value = Number((partial as Record<string, unknown>)[key]);
      if (Number.isFinite(value)) params[key] = value;
    }
  }

  /** A new track, a seek or a loop wrap: silence the grains and start the random sequence over. */
  reset(): void {
    for (let i = 0; i < this.liveCount; i += 1) this.free.push(this.live[i]);
    this.liveCount = 0;
    this.untilNext = 0;
    this.detached = false;
    this.anchorSec = -1;
    this.lastHold = -1;
    this.lastPlayheadSec = -1;
    this.reseed();
  }

  /** Seeded, so a cloud repeats: the same Orbiter makes the same grains in edit and in play. */
  reseed(): void {
    this.seed = 0x9e3779b9;
  }

  /** mulberry32: a cheap seeded generator, 0 … 1. */
  random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  sampleAt(pcm: Pcm, channel: number, frame: number): number {
    let start = 0;
    for (let i = 0; i < pcm.length; i += 1) {
      const chunk = pcm[i];
      const length = chunk[0]?.length ?? 0;
      if (frame < start + length) return chunk[channel % chunk.length][frame - start];
      start += length;
    }
    return 0;
  }

  spawn(totalFrames: number, density: number, eventTime: number): void {
    if (this.free.length === 0) return;
    const p = this.params;
    const rate = this.sampleRate;
    const duration = Math.max(2, Math.min(totalFrames - 1, Math.round(p.sizeSec * rate)));
    const spray = p.spraySec > 0 ? (this.random() * 2 - 1) * p.spraySec : 0;
    const reversed = p.reverse > 0 && this.random() < p.reverse;
    const pitch = 2 ** (Math.max(-48, Math.min(48, p.semitones)) / 12);
    // The frames it reads at its pitch: its start keeps all of them inside the track, so no grain
    // is cut at an end mid-envelope.
    const reach = Math.min(totalFrames - 2, Math.ceil(duration * pitch) + 1);
    const start = Math.max(0, Math.min(totalFrames - reach - 1, Math.round((this.pointerSec + spray) * rate)));
    const pan = p.spread > 0 ? (this.random() * 2 - 1) * Math.min(1, p.spread) : 0;
    // Constant power per channel: each side keeps its own channel, so a stereo track never cancels;
    // the centre plays both at unity.
    const angle = (pan + 1) * Math.PI * 0.25;
    // Fixed at birth: the grain's level from the overlap as it was, and its envelope's slopes.
    const peak = 1 / Math.sqrt(Math.max(1, density * p.sizeSec));
    const shape = Math.max(0.05, Math.min(0.95, p.shape));
    const attack = Math.max(1, Math.round(duration * shape));
    const grain = this.free.pop() as Grain;
    // Reversed, it starts on the last frame it reads, so the frame after it is still in the track.
    grain.position = reversed ? start + reach - 1 : start;
    grain.increment = reversed ? -pitch : pitch;
    grain.age = 0;
    grain.duration = duration;
    grain.attack = attack;
    grain.envelope = 0;
    grain.up = 1 / attack;
    grain.down = 1 / Math.max(1, duration - attack);
    grain.gainLeft = peak * Math.SQRT2 * Math.cos(angle);
    grain.gainRight = peak * Math.SQRT2 * Math.sin(angle);
    this.live[this.liveCount] = grain;
    this.liveCount += 1;
    this.events.push({
      time: eventTime,
      positionSec: start / rate,
      positionNorm: start / totalFrames,
      durationSec: duration / rate,
      pan,
      pitch,
      reversed,
      pointerSec: this.pointerSec,
    });
  }

  /**
   * One render quantum, after the player has written `output`. `playheadSec` is where the player
   * reads the track, `transportRate` how fast it moves (negative backwards).
   */
  process(output: Float32Array[], pcm: Pcm, playheadSec: number, playing: boolean, transportRate: number, nowSec: number): void {
    const p = this.params;
    const mix = Math.max(0, Math.min(1, p.mix));
    // Dry (0 %), settled and silent, the grains cost nothing.
    if (mix <= 0.001 && this.mixNow <= 0.001 && this.liveCount === 0) {
      this.mixNow = 0;
      return;
    }
    const blockSize = output[0]?.length ?? 0;
    let totalFrames = 0;
    for (let i = 0; i < pcm.length; i += 1) totalFrames += pcm[i][0]?.length ?? 0;
    if (!playing || blockSize === 0 || totalFrames < 4 || !Number.isFinite(playheadSec)) {
      // Paused, the player is silent and so are the grains; they start over on play.
      if (this.liveCount > 0) this.reset();
      this.mixNow = mix;
      return;
    }

    const rate = this.sampleRate;
    const durationSec = totalFrames / rate;
    const naturalRate = Number.isFinite(transportRate) ? transportRate : 1;
    const dt = blockSize / rate;
    // A seek or a loop wrap: the playhead landed somewhere its rate didn't take it. The random
    // sequence starts over; sounding grains finish their envelopes, so nothing is cut.
    const expected = this.lastPlayheadSec + this.lastRate * dt;
    const jumped = this.lastPlayheadSec >= 0 && Math.abs(playheadSec - expected) > 0.25;
    if (jumped) {
      this.reseed();
      this.untilNext = 0;
    }
    this.lastPlayheadSec = playheadSec;
    this.lastRate = naturalRate;

    const hold = p.hold >= 0.5 ? 1 : 0;
    const seek = Math.max(-3, Math.min(3, p.seek));
    const seeking = Math.abs(seek) >= 0.001;
    let step: number;
    if (hold) {
      // Hold: the pointer sits at Position, and Seek sends it travelling from there.
      const anchor = Math.max(0, Math.min(1, p.position)) * durationSec;
      if (!seeking || this.lastHold !== 1 || anchor !== this.anchorSec) this.pointerSec = anchor;
      this.anchorSec = anchor;
      this.detached = seeking;
      step = seek;
    } else {
      // Follow: the pointer rides the playhead; Seek adds to the transport's rate and detaches it
      // until the next jump, which brings it back.
      if (!seeking || !this.detached || this.lastHold !== 0 || jumped) this.pointerSec = playheadSec;
      this.anchorSec = -1;
      this.detached = seeking;
      step = naturalRate + seek;
    }
    this.lastHold = hold;
    const pointerStep = step / rate;

    // The overlap cap: above it, density is lowered to cap / size.
    const sizeSec = Math.max(0.02, Math.min(0.5, p.sizeSec));
    const density = Math.max(0.5, Math.min(80, p.density, this.overlapCap / sizeSec));
    const interval = rate / density;
    const events = this.events;
    events.length = 0;

    const one = pcm.length === 1;
    const left = one ? pcm[0][0] : null;
    const right = one ? pcm[0][pcm[0].length > 1 ? 1 : 0] : null;
    const outLeft = output[0];
    const outRight = output[1] ?? null;
    const live = this.live;
    const last = totalFrames - 1;

    for (let frame = 0; frame < blockSize; frame += 1) {
      this.mixNow += (mix - this.mixNow) * this.smoothing;
      if (this.untilNext <= 0) {
        this.spawn(totalFrames, density, nowSec + frame / rate);
        this.untilNext += interval;
      }
      this.untilNext -= 1;

      let sumLeft = 0;
      let sumRight = 0;
      for (let i = 0; i < this.liveCount; i += 1) {
        const grain = live[i];
        const position = grain.position;
        const base = position | 0;
        const fraction = position - base;
        let a: number;
        let b: number;
        let c: number;
        let d: number;
        if (left && right) {
          a = left[base]; b = left[base + 1]; c = right[base]; d = right[base + 1];
        } else {
          a = this.sampleAt(pcm, 0, base); b = this.sampleAt(pcm, 0, base + 1);
          c = this.sampleAt(pcm, 1, base); d = this.sampleAt(pcm, 1, base + 1);
        }
        const envelope = grain.envelope;
        sumLeft += (a + (b - a) * fraction) * envelope * grain.gainLeft;
        sumRight += (c + (d - c) * fraction) * envelope * grain.gainRight;
        grain.envelope = grain.age < grain.attack ? envelope + grain.up : Math.max(0, envelope - grain.down);
        grain.position = position + grain.increment;
        grain.age += 1;
        if (grain.age >= grain.duration || grain.position < 0 || grain.position >= last) {
          // Swap-remove: only sounding grains are ever walked.
          this.liveCount -= 1;
          live[i] = live[this.liveCount];
          this.free.push(grain);
          i -= 1;
        }
      }

      const dry = 1 - this.mixNow;
      outLeft[frame] = outLeft[frame] * dry + sumLeft * this.mixNow;
      if (outRight) outRight[frame] = outRight[frame] * dry + sumRight * this.mixNow;
      this.pointerSec += pointerStep;
      if (this.detached) {
        // A travelling pointer wraps at the track's ends.
        if (this.pointerSec < 0) this.pointerSec += durationSec;
        else if (this.pointerSec >= durationSec) this.pointerSec -= durationSec;
      }
    }

    // Settled at 0 %: what still sounds is inaudible, so it goes now.
    if (mix <= 0.001 && this.mixNow <= 0.001) this.reset();
    if (events.length) this.emit(events.slice());
  }
}
