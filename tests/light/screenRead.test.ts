// @vitest-environment node
/** The mean colour of an area of the drawn picture: where it reads, and what it says. */
import { describe, it, expect } from 'vitest';
import { readScreenArea } from '../../src/light/screenRead';

function makeGl(colourAt: (x: number, y: number) => [number, number, number]) {
  const reads: Array<{ x: number; y: number; width: number; height: number }> = [];
  return {
    reads,
    RGBA: 1,
    UNSIGNED_BYTE: 2,
    readPixels(x: number, y: number, width: number, height: number, _format: number, _type: number, out: Uint8Array) {
      reads.push({ x, y, width, height });
      for (let line = 0; line < height; line += 1) {
        for (let pixel = 0; pixel < width; pixel += 1) out.set(colourAt(x + pixel, y + line), (line * width + pixel) * 4);
      }
    },
  };
}

describe('reading an area of the picture', () => {
  it('reads one strip per row, inside the picture’s own part of the buffer', () => {
    const gl = makeGl(() => [255, 0, 0]);
    const frame = { x: 1000, y: 600, width: 800, height: 400 };
    expect(readScreenArea(gl, frame, { x: 0.5, y: 0.5, size: 0.5 })).toEqual({ r: 1, g: 0, b: 0 });
    expect(gl.reads).toHaveLength(5);
    for (const read of gl.reads) {
      expect(read.width).toBe(200);
      expect(read.x).toBe(1300);
      expect(read.y).toBeGreaterThanOrEqual(700);
      expect(read.y + read.height).toBeLessThanOrEqual(900);
    }
  });

  it('counts down from the top, as the settings do', () => {
    // The top half of the picture is blue, the bottom half red (the buffer counts up from the bottom).
    const gl = makeGl((_x, y) => (y >= 200 ? [0, 0, 255] : [255, 0, 0]));
    const frame = { x: 0, y: 0, width: 400, height: 400 };
    expect(readScreenArea(gl, frame, { x: 0.5, y: 0.2, size: 0.2 })).toEqual({ r: 0, g: 0, b: 1 });
    expect(readScreenArea(gl, frame, { x: 0.5, y: 0.8, size: 0.2 })).toEqual({ r: 1, g: 0, b: 0 });
  });

  it('stays inside the picture at its edges, and says nothing when there is none', () => {
    const gl = makeGl(() => [10, 10, 10]);
    const frame = { x: 50, y: 50, width: 300, height: 200 };
    readScreenArea(gl, frame, { x: 1, y: 0, size: 1 });
    for (const read of gl.reads) {
      expect(read.x).toBeGreaterThanOrEqual(50);
      expect(read.x + read.width).toBeLessThanOrEqual(350);
      expect(read.y).toBeGreaterThanOrEqual(50);
      expect(read.y + read.height).toBeLessThanOrEqual(250);
    }
    expect(readScreenArea(null, frame, { x: 0.5, y: 0.5, size: 0.3 })).toBeNull();
    expect(readScreenArea(gl, { x: 0, y: 0, width: 4, height: 4 }, { x: 0.5, y: 0.5, size: 0.3 })).toBeNull();
  });
});
