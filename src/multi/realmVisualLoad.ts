/**
 * How demanding the realm's visuals are on this device, read live from the realm's own frames: every
 * stage is drawn by one loop on one canvas, so the reading is of all of them together. The same
 * sampler and scale as a single Orbiter's (`visual/visualLoad.ts`); here the frames come from the
 * compositor's probe instead of a voice's own loop.
 */
import { DRAW_PROBE_MS, createFrameSampler, type VisualLoad } from '../visual/visualLoad';

/** The compositor's watch on its frames (`setFrameProbe`); absent where nothing draws (the audio-first mode). */
export interface FrameProbeHost {
  setFrameProbe?(probe: { everyMs: number; onFrame(nowMs: number): void; onDraw(workMs: number, calls: number, triangles: number): void } | null): void;
}

/** What is drawing on the stages: the visual modules (ids, one per instance) and how many are switched on. */
export interface RealmDrawing {
  modules: readonly string[];
  on: number;
}

export interface RealmVisualReading extends VisualLoad, RealmDrawing {}

/** `drawing` null: nothing on the stages, so no reading. */
export function watchRealmVisuals(host: FrameProbeHost, drawing: () => RealmDrawing | null) {
  const sampler = createFrameSampler();
  let last: number | null = null;
  host.setFrameProbe?.({
    everyMs: DRAW_PROBE_MS,
    onFrame(nowMs) {
      // The first frame, and the first after a pause, carry no time: the sampler drops those itself.
      sampler.push(last === null ? 0 : nowMs - last, nowMs);
      last = nowMs;
    },
    onDraw: sampler.draw,
  });
  return {
    /** The reading now, or null while nothing is drawing (a hidden tab, the 3D off, just opened). */
    read(): RealmVisualReading | null {
      const drawn = drawing();
      if (!drawn) return null;
      const reading = typeof document !== 'undefined' && document.hidden ? null : sampler.read(performance.now());
      return reading && { ...reading, ...drawn };
    },
    dispose() {
      host.setFrameProbe?.(null);
    },
  };
}
