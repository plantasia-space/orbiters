/**
 * How demanding the Orbiter's visuals are on THIS device, read from what it does. Unlike the sound,
 * which can only be weighed from a table, the page can time its own drawing.
 *
 * Two readings, and the heavier counts:
 * - the share of a frame the scene uses: one frame in a while is timed to the end of its drawing
 *   (`DrawProbe`), against the time a frame has at 60 a second. It rises with every module, long
 *   before anything stutters;
 * - the time between frames at the slow end (a high percentile, not the average): frames dropping.
 *
 * Both land on the sound's load scale (`moduleLoad`), so the two share the steps, the words and the
 * flask. It is a measurement of the drawing on this device (processor and graphics chip together), not
 * of the whole device: a display that refreshes slower than 60 Hz (a phone saving power draws 30)
 * reads as heavy, because that is what the eye gets.
 */
import { LOAD_STEPS, loadStep, type LoadStep } from '../audio/modules/loadSteps';

/** The time a frame has at 60 a second: what a share is taken of. */
export const FRAME_BUDGET_MS = 1000 / 60;

/**
 * Where each step begins, in the order of `LOAD_STEPS`: as a share of a frame, and as the time between
 * frames (smooth at 60 a second, struggling below 30). The one place for the visual thresholds.
 */
export const SHARE_STEPS: readonly number[] = Object.freeze([0, 0.4, 0.7, 1]);
export const FRAME_MS_STEPS: readonly number[] = Object.freeze([1000 / 60, 1000 / 50, 1000 / 40, 1000 / 30]);

/** A frame this long missed its turn: over two frames' time at 60 a second. */
export const LATE_FRAME_MS = 2 * FRAME_BUDGET_MS;

/** The frames the reading is taken over: about four seconds at 60 a second. */
const WINDOW = 240;
/** Fewer frames than this say nothing yet. */
const MIN_FRAMES = 30;
/** The slow end: one frame in ten is this slow or slower. */
const PERCENTILE = 0.9;
/** No frame for this long: the scene is not drawing (hidden tab, 3D off), and the reading is dropped. */
const STALE_MS = 1500;
/** How often a frame is timed, and how many timed frames the share is the middle of. */
export const DRAW_PROBE_MS = 500;
const DRAWS = 5;

/** A value on the sound's load scale, straight between the steps; past the last it keeps the slope. */
function onSteps(value: number, steps: readonly number[]): number {
  const last = steps.length - 1;
  if (!(value > steps[0])) return LOAD_STEPS[0].from;
  for (let i = 1; i <= last; i += 1) {
    if (value < steps[i]) {
      const t = (value - steps[i - 1]) / (steps[i] - steps[i - 1]);
      return LOAD_STEPS[i - 1].from + t * (LOAD_STEPS[i].from - LOAD_STEPS[i - 1].from);
    }
  }
  // The flask is full; heavier still compares as heavier.
  const slope = (LOAD_STEPS[last].from - LOAD_STEPS[last - 1].from) / (steps[last] - steps[last - 1]);
  return LOAD_STEPS[last].from + (value - steps[last]) * slope;
}

/** The share of a frame the scene uses (0 … 1 and past it), on the sound's load scale. */
export const shareLoad = (share: number): number => onSteps(share, SHARE_STEPS);
/** The time between frames, on the sound's load scale: nothing while smooth, full when frames drop. */
export const frameLoad = (frameMs: number): number => onSteps(frameMs, FRAME_MS_STEPS);

export interface VisualLoad {
  /** Frames a second, on average, whole. */
  fps: number;
  /** The time between frames at the slow end. */
  slowFrameMs: number;
  /** What a timed frame took, callbacks and drawing; null where frames are not timed. */
  workMs: number | null;
  /** `workMs` as a share of a frame at 60 a second. */
  share: number | null;
  /** What the timed frame drew. */
  calls: number;
  triangles: number;
  /** On the sound's scale: the flask and `loadStep` read it as they read the sound's total. */
  total: number;
  step: LoadStep;
  /** Frames in the window that missed their turn (took over two frames' time): where the audio's own
   *  drops are not counted (Safari), the closest sign of a page too busy to keep up. */
  late: number;
  /** The load comes from frames arriving slowly, not from what drawing one takes: the device may be saving power or busy with something else. */
  slow: boolean;
}

export interface FrameSampler {
  /** One drawn frame: the time since the one before, and when (ms). Cheap enough for a frame callback. */
  push(frameMs: number, nowMs: number): void;
  /** One timed frame: what it took and what it drew. */
  draw(workMs: number, calls: number, triangles: number): void;
  /** The reading now, or null while there is nothing to say (too few frames, or none lately). */
  read(nowMs: number): VisualLoad | null;
  reset(): void;
}

export function createFrameSampler(): FrameSampler {
  const frames = new Float32Array(WINDOW);
  const sorted = new Float32Array(WINDOW);
  let count = 0;
  let at = 0;
  let sum = 0;
  let lastAt = -Infinity;
  const draws = new Float32Array(DRAWS);
  const sortedDraws = new Float32Array(DRAWS);
  let drawCount = 0;
  let drawAt = 0;
  let calls = 0;
  let triangles = 0;

  const reset = () => {
    count = 0;
    at = 0;
    sum = 0;
    drawCount = 0;
    drawAt = 0;
  };

  return {
    push(frameMs, nowMs) {
      // Back from a pause (a hidden tab, the 3D off): what was drawn before it says nothing about what
      // is drawn now, and the frame that spans the pause is not a frame.
      const paused = nowMs - lastAt > STALE_MS;
      lastAt = nowMs;
      if (paused) {
        reset();
        return;
      }
      // The first frame after the loop was stopped carries no time.
      if (!(frameMs > 0)) return;
      if (count === WINDOW) sum -= frames[at];
      else count += 1;
      frames[at] = frameMs;
      // What was stored, as it was stored: the sum takes off exactly what it added.
      sum += frames[at];
      at = (at + 1) % WINDOW;
    },
    draw(workMs, drawnCalls, drawnTriangles) {
      if (!(workMs >= 0)) return;
      draws[drawAt] = workMs;
      drawAt = (drawAt + 1) % DRAWS;
      if (drawCount < DRAWS) drawCount += 1;
      calls = drawnCalls;
      triangles = drawnTriangles;
    },
    read(nowMs) {
      if (nowMs - lastAt > STALE_MS) {
        // What was drawn before the pause says nothing about what is drawn after it.
        reset();
        return null;
      }
      if (count < MIN_FRAMES) return null;
      const window = sorted.subarray(0, count);
      window.set(frames.subarray(0, count));
      window.sort();
      const slowFrameMs = window[Math.min(count - 1, Math.floor(count * PERCENTILE))];
      let late = 0;
      for (let i = count - 1; i >= 0 && window[i] > LATE_FRAME_MS; i -= 1) late += 1;
      let workMs: number | null = null;
      if (drawCount > 0) {
        // The middle one: a timed frame that met a busy moment does not move the reading.
        const middle = sortedDraws.subarray(0, drawCount);
        middle.set(draws.subarray(0, drawCount));
        middle.sort();
        workMs = middle[drawCount >> 1];
      }
      const share = workMs === null ? null : workMs / FRAME_BUDGET_MS;
      const fromFrames = frameLoad(slowFrameMs);
      const fromDrawing = share === null ? 0 : shareLoad(share);
      const total = Math.max(fromFrames, fromDrawing);
      return { fps: Math.round((1000 * count) / sum), slowFrameMs, workMs, share, calls, triangles, total, step: loadStep(total), slow: fromFrames > fromDrawing, late };
    },
    reset,
  };
}
