/**
 * The One series' picture parts, shared by its screens: a 3 × 5 dot-matrix numeral, a ladder meter,
 * a needle dial and an isometric triangular prism, as ModuleScreen scene items. Plot-height units,
 * origin at the bottom centre, y up; a 240 px panel is about ±1.05 wide. Every size and position a
 * screen gives them comes from a real value (a reading, or what Amount moves inside).
 */
import type { ModuleScreenSceneFrame, ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { figureBox, screenNumeral } from '../../screenKit';

export { dotNumeral } from '../../screenKit';

export type SceneItem = ModuleScreenSceneItem;
export type Point = readonly [number, number];

/** A ladder meter's place in the frame: `steps` dashes from `y0` up to `y1`, the lowest `lit` lit. */
export type LadderSpec = { y0: number; y1: number; steps: number; lit: number };

/**
 * A picture drawn centred on x 0 with the value on the screen's number (top of the left rail) and its
 * ladder centred in the right rail: both placed by the frame, as on every One screen.
 */
export const withNumeral = (picture: readonly SceneItem[], text: string, lit: boolean, rung?: LadderSpec) =>
  ({ half, unit }: ModuleScreenSceneFrame): SceneItem[] => [
    ...picture,
    ...(rung ? ladder(figureBox(half, unit).ladderX - LADDER_W / 2, rung.y0, rung.y1, rung.steps, rung.lit) : []),
    ...screenNumeral(text, half, unit, lit),
  ];

/** A ladder's dash, plot heights. */
const LADDER_W = 0.12;

/** A ladder meter: `steps` short dashes from `y0` up to `y1`, the lowest `lit` in the accent. */
export function ladder(x: number, y0: number, y1: number, steps: number, lit: number): SceneItem[] {
  return Array.from({ length: steps }, (_, i) => {
    const y = y0 + ((y1 - y0) * i) / (steps - 1);
    const on = i < lit;
    return { pts: [[x, y], [x + LADDER_W, y]], ink: on ? 'accent' : 'muted', w: on ? 2 : 1.4, op: on ? 1 : 0.35 };
  });
}

// Isometric: X right-back, Y left-back, Z up, scaled so a press fits between the rails.
const ISO = Math.cos(Math.PI / 6);
const ISO_SCALE = 0.62;
export const iso = (cx: number, by: number, x: number, y: number, z: number): Point =>
  [cx + (x - y) * ISO * ISO_SCALE, by + ((x + y) * 0.5 + z) * ISO_SCALE];

/** The corners of an equilateral footprint, circumradius 1, one corner towards the viewer. */
const CORNERS = [225, 345, 105].map((deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)] as const);

/**
 * A wireframe triangular prism, visible edges only: footprint circumradius `r` centred at (`cx`,
 * `by`), from height `z0`, `h` tall, one corner towards the viewer (the top face points down).
 */
export function prism(cx: number, by: number, r: number, z0: number, h: number, look: Partial<SceneItem>): SceneItem[] {
  const p = (i: number, z: number) => iso(cx, by, r * CORNERS[i][0], r * CORNERS[i][1], z);
  const top = z0 + h;
  return [
    { pts: [p(0, top), p(1, top), p(2, top)], close: true, ...look },
    { pts: [p(0, z0), p(0, top)], ...look },
    { pts: [p(1, z0), p(1, top)], ...look },
    { pts: [p(2, z0), p(2, top)], ...look },
    { pts: [p(1, z0), p(0, z0), p(2, z0)], ...look },
  ];
}

/** The bargraph a One unit reports its input level on, 0 … 1 in twentieths: what its picture moves with. */
export const LEVEL = 'level';

/** The live input level from the unit's readings: 0 when it isn't playing, so the picture rests. */
export const liveLevel = (readings: Readonly<Record<string, number>> | null | undefined): number =>
  Math.max(0, Math.min(1, readings?.[LEVEL] ?? 0));

/** The screen's words while the unit is bypassed: the picture dims, the readouts empty. */
export const BYPASSED = { state: 'bypassed', stateLabel: 'Bypassed' } as const;

/**
 * The word after Amount's caption: which side of the bipolar knob it is on, from the SPEC's
 * mapping notes (light glue / dense, warmth / crunch on the right; the left side's character).
 * Off at 0 (and inside a unit's dead zone, `dead` in Amount units), the second right-hand word
 * past half.
 */
export const zoneWord = (low: string, high: string, left = 'Off', dead = 0) => (amount: number): string =>
  Math.abs(amount) <= dead ? 'Off' : amount < 0 ? left : amount <= 50 ? low : high;
