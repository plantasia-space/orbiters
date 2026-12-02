/**
 * @file src/ui/react/regions/MultiOrbiterFocusFrame.tsx
 * @description The focused-tile marker for the multi-orbiter view: the design-kit FourCornerCard's
 * brand corner brackets at the tile edges — corners only, not a full ring — shown on the focused tile(s).
 *
 * Each tile mounts its own orbiter UI bound to its voice; this reads the tile's `voiceId` from the
 * engine context and subscribes to the realm's SELECTION set, rendering the frame whenever THIS tile is
 * selected. In single-focus the selection is exactly the one active tile, so this is identical
 * to the old active-only behaviour. When several tiles are shift-selected, the PRIMARY tile draws solid
 * accent corners and the other selected tiles draw dimmer corners, so the multi-focus state reads clearly.
 * Single-orbiter has no `voiceId` (one always-focused orbiter) so it never renders a frame.
 * Pointer-transparent, so it never blocks interaction with the tile.
 */
import { useEffect, useState } from 'react';
import { FourCornerCard } from 'plantasia.space-design/react';
import { useEngine, useEngineTile } from '../engine/EngineContext';

export function MultiOrbiterFocusFrame() {
  const { voiceId } = useEngine();
  const tile = useEngineTile();
  const [isPrimary, setPrimary] = useState(() => tile.isPrimary());
  const [selected, setSelected] = useState(() => tile.isSelected());
  // Follow the realm's focused voice (primary) AND the selection set. Re-seed on (re)subscribe: the
  // SAME component instance can be reused for a different voice (rearrange/reconcile), and must not
  // keep the previous voice's state until the next selection change.
  useEffect(() => {
    const read = () => {
      setPrimary(tile.isPrimary());
      setSelected(tile.isSelected());
    };
    read();
    return tile.subscribe(read);
  }, [tile]);

  if (voiceId == null || !selected) return null;

  // Primary keeps the full-strength accent; secondary-selected tiles are dimmed so the primary (the tile
  // whose knobs echo out, and the theme/keyboard target) stays visually distinct within the selection.
  const cornerColors = isPrimary
    ? 'var(--color1, #ffffff)'
    : 'color-mix(in srgb, var(--color1, #ffffff) 55%, transparent)';

  return (
    <div
      className="orbiters-react-ui__focus-frame"
      data-focus-role={isPrimary ? 'primary' : 'selected'}
      aria-hidden="true"
    >
      {/* Corners only — no content; the card fills the tile (its `-card` box is 100%×100%) so the
          brackets, which are absolute to that box, land at the tile edges. The card reveals its
          corners on hover by default, which this frame can never trigger: the wrapper is
          pointer-events:none and there is nothing focusable inside. These corners ARE the focus
          state, so they stay on. */}
      <FourCornerCard
        className="orbiters-react-ui__focus-frame-card"
        cornerColors={cornerColors}
        alwaysShowCorners
      >
        <></>
      </FourCornerCard>
    </div>
  );
}
