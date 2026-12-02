/**
 * MIDI-learn stacking order across the layers that fight for the same z window.
 *
 * The learn affordances live on <body>, but the surfaces they must sit above are declared in
 * other files — so the invariant is a relationship between magic numbers no single module owns.
 * It has already broken once: the multi-stage studio root (a fixed, full-viewport layer) sat one
 * step ABOVE the overlay boxes, so in every collection the boxes still painted (the studio is
 * transparent there) while every click landed on the control underneath instead of arming a
 * mapping — "the boxes appear but clicking does nothing".
 *
 * The window is bounded on both ends: above the shared realm canvas (or the studio vanishes
 * behind the 3D scene) and below a host page's shell chrome at 50 (or the de-iframed Feed embed
 * gets its nav / player bar covered). Assert the whole ladder, not just one pair.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

/** The one number a file declares for `pattern`, as an integer. Fails loudly if it moved. */
function zValue(source: string, pattern: RegExp, label: string) {
  const match = source.match(pattern);
  if (!match) throw new Error(`could not find the ${label} z-index — did the declaration move?`);
  return Number(match[1]);
}

// The host page's shell chrome (nav / header / player bar) sits at 50; everything the engine
// stamps has to stay under it so an embedding page keeps its own layering.
const HOST_CHROME_Z = 50;

describe('MIDI-learn overlay stacking', () => {
  const studioZ = zValue(
    read('../../src/ui/react/studio/multiStage/MultiStageStudio.tsx'),
    /zIndex:\s*(\d+)/,
    'multi-stage studio root',
  );
  const overlayZ = zValue(
    read('../../src/ui/midi/MidiOverlayManager.ts'),
    /overlay\.style\.zIndex\s*=\s*'(\d+)'/,
    'learn overlay',
  );
  const badgeZ = zValue(
    read('../../src/ui/midi/MidiIndicatorManager.ts'),
    /indicator\.style\.zIndex\s*=\s*'(\d+)'/,
    'CH/CC badge',
  );

  it('puts the learn overlays above the multi-stage studio so their clicks land', () => {
    // Below or equal and the studio swallows every learn click in collection / queue mode.
    expect(overlayZ).toBeGreaterThan(studioZ);
  });

  it('puts the CH/CC badges above the overlay boxes that tint them', () => {
    expect(badgeZ).toBeGreaterThan(overlayZ);
  });

  it('keeps the whole learn ladder below a host page shell chrome', () => {
    expect(Math.max(studioZ, overlayZ, badgeZ)).toBeLessThan(HOST_CHROME_Z);
  });
});
