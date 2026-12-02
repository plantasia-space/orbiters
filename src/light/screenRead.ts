/**
 * @file src/light/screenRead.ts
 * @description The mean colour of an area of the picture just drawn.
 *
 * A grid of small patches rather than the whole area, so a big area costs what a small one does.
 * Reading back makes the graphics chip finish the frame first, and every read is a trip to it: so
 * each row of the grid is ONE read, a thin strip across the area, and the patches are taken out of
 * the strip here. Five reads, whatever the size.
 */

import type { ScreenArea } from './lightSettings';

/** Channels 0..1, the mean over the area. */
export interface ScreenColour {
  r: number;
  g: number;
  b: number;
}

/** The part of the drawing buffer a picture occupies: device px, bottom-left origin. */
export interface PictureFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PixelReader {
  readPixels(x: number, y: number, width: number, height: number, format: number, type: number, pixels: Uint8Array): void;
  isContextLost?(): boolean;
  readonly RGBA: number;
  readonly UNSIGNED_BYTE: number;
}

/** Reads per side of the grid, and the side of each read in px. */
const GRID = 5;
const PATCH = 2;
let strip = new Uint8Array(0);

/**
 * The mean colour of `area` inside `frame`, or null when nothing can be read. Call it right after
 * the draw, in the same frame: the buffer is not kept between frames.
 */
export function readScreenArea(gl: PixelReader | null | undefined, frame: PictureFrame, area: ScreenArea): ScreenColour | null {
  if (!gl || gl.isContextLost?.() || frame.width < PATCH * GRID || frame.height < PATCH * GRID) return null;
  const side = Math.round(Math.max(PATCH * GRID, Math.min(frame.width, frame.height) * area.size));
  const width = Math.min(side, frame.width);
  const height = Math.min(side, frame.height);
  // The settings count down from the top; the buffer counts up from the bottom. Held inside the picture.
  const left = Math.round(Math.min(frame.x + frame.width - width, Math.max(frame.x, frame.x + frame.width * area.x - width / 2)));
  const bottom = Math.round(Math.min(frame.y + frame.height - height, Math.max(frame.y, frame.y + frame.height * (1 - area.y) - height / 2)));
  if (strip.length < width * PATCH * 4) strip = new Uint8Array(width * PATCH * 4);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let row = 0; row < GRID; row += 1) {
    const y = bottom + Math.min(height - PATCH, Math.floor(height * ((row + 0.5) / GRID)));
    gl.readPixels(left, y, width, PATCH, gl.RGBA, gl.UNSIGNED_BYTE, strip);
    for (let column = 0; column < GRID; column += 1) {
      const x = Math.min(width - PATCH, Math.floor(width * ((column + 0.5) / GRID)));
      for (let line = 0; line < PATCH; line += 1) {
        for (let pixel = 0; pixel < PATCH; pixel += 1) {
          const at = (line * width + x + pixel) * 4;
          r += strip[at];
          g += strip[at + 1];
          b += strip[at + 2];
        }
      }
    }
  }
  const count = GRID * GRID * PATCH * PATCH * 255;
  return { r: r / count, g: g / count, b: b / count };
}
