// @vitest-environment jsdom
/**
 * The MIDI Learn context menu.
 *
 * - Where it opens: clicking a learnable control near the bottom of the viewport once opened the menu
 *   downward off the bottom edge, so "Delete" was clipped and unreachable. The menu opens downward when
 *   there's room, flips up when there isn't, and clamps both axes to the viewport.
 * - Its layer: opening the menu must not stamp an inline z-index. The layer is owned by the
 *   `#midi-context-menu.show` CSS rule (a modest value that sits below a host page's shell chrome); an
 *   inline z-index would re-raise the menu above the host chrome in the embed.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MidiContextMenu, computeContextMenuPosition } from '../../src/input/midi/contextMenu';

const VIEWPORT = { innerWidth: 1000, innerHeight: 800 }; // margin defaults to 8
const MENU = { width: 150, height: 90 };

describe('computeContextMenuPosition', () => {
  it('opens downward from the anchor when there is room below', () => {
    const anchor = { left: 100, top: 100, bottom: 120 };
    expect(computeContextMenuPosition(anchor, MENU, VIEWPORT)).toEqual({ top: 120, left: 100 });
  });

  it('flips UP (opens above the control) when there is no room below — the bug', () => {
    const anchor = { left: 100, top: 760, bottom: 780 }; // near the bottom edge
    // 780 + 90 = 870 > 800 - 8 → flip: top = 760 - 90 = 670 (fully on screen, Delete reachable)
    expect(computeContextMenuPosition(anchor, MENU, VIEWPORT)).toEqual({ top: 670, left: 100 });
  });

  it('clamps to the right edge when the anchor is far right', () => {
    const anchor = { left: 900, top: 100, bottom: 120 };
    // 900 + 150 = 1050 > 1000 - 8 → left = 1000 - 150 - 8 = 842
    expect(computeContextMenuPosition(anchor, MENU, VIEWPORT)).toEqual({ top: 120, left: 842 });
  });

  it('clamps to the left edge when the anchor is off-screen left', () => {
    const anchor = { left: -20, top: 100, bottom: 120 };
    expect(computeContextMenuPosition(anchor, MENU, VIEWPORT)).toEqual({ top: 120, left: 8 });
  });

  it('falls back to a bottom-clamped position when there is no room above OR below', () => {
    const shortViewport = { innerWidth: 1000, innerHeight: 100 };
    const anchor = { left: 100, top: 80, bottom: 95 };
    // flip would give 80 - 90 = -10 (< margin) → clamp: max(8, 100 - 90 - 8) = max(8, 2) = 8
    expect(computeContextMenuPosition(anchor, MENU, shortViewport)).toEqual({ top: 8, left: 100 });
  });
});

describe('MidiContextMenu open() z-index', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="midi-context-menu">
        <div id="midi-context-learn"></div>
        <div id="midi-context-delete"></div>
        <div id="midi-context-close"></div>
      </div>
      <div id="target-widget" data-automatable="true"></div>
    `;
  });

  it('does not set an inline z-index on the menu when opened (CSS owns the layer)', () => {
    const menu = new MidiContextMenu({ onLearn() {}, onDelete() {}, onCancel() {} });
    const target = document.getElementById('target-widget') as HTMLElement;
    const event = { preventDefault() {}, stopPropagation() {} } as unknown as Event;

    menu.open(event, target);

    const el = document.getElementById('midi-context-menu') as HTMLElement;
    expect(el.classList.contains('show')).toBe(true);
    expect(el.style.zIndex).toBe(''); // no inline override — the .show CSS rule wins
  });
});
