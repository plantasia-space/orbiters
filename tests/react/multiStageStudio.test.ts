// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mountMultiStageStudio } from '../../src/ui/react/studio/multiStage/MultiStageStudio';
import { DEFAULT_HEIGHT as DEFAULT_DRAWER_HEIGHT } from '../../src/ui/react/studio/multiStage/CardDrawer';
import { DEFAULT_WIDTH as DEFAULT_LOCAL_PANEL_WIDTH } from '../../src/ui/react/studio/multiStage/LocalFilesPanel';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

let mobileNav = false;

const PopoverContext = React.createContext<{ isOpen: boolean; setOpen: (next: boolean) => void } | null>(null);

vi.mock('plantasia.space-design/react', async (importOriginal) => {
  // The side panel is the real one: its edge is what the width tests drag.
  const { SideDock } = await importOriginal<typeof import('plantasia.space-design/react')>();
  const passthrough = ({ children, ...props }: Loose) => React.createElement('div', props, children);
  const button = ({ children, onClick, onPressedChange, ...props }: Loose) =>
    React.createElement(
      'button',
      {
        ...props,
        onClick: (event: Loose) => {
          onClick?.(event);
          onPressedChange?.(!props.pressed);
        },
      },
      children,
    );
  const explicit = {
    // DOM hint behavior is covered separately; this suite isolates the Studio furniture.
    ControlHint: class { setEnabled() {} refresh() {} dispose() {} },
    AlertDialog: passthrough,
    AlertDialogAction: button,
    AlertDialogCancel: button,
    AlertDialogContent: passthrough,
    AlertDialogDescription: passthrough,
    AlertDialogFooter: passthrough,
    AlertDialogHeader: passthrough,
    AlertDialogTitle: passthrough,
    Avatar: passthrough,
    AvatarFallback: passthrough,
    AvatarImage: (props: Loose) => React.createElement('img', props),
    Badge: passthrough,
    BottomNavBar: passthrough,
    Button: button,
    CornerButton: button,
    DropdownMenu: passthrough,
    DropdownMenuContent: passthrough,
    DropdownMenuItem: passthrough,
    DropdownMenuRadioGroup: passthrough,
    DropdownMenuRadioItem: passthrough,
    DropdownMenuSeparator: passthrough,
    DropdownMenuTrigger: passthrough,
    FourCornerCard: passthrough,
    // The card rail's own context menu. Needed as soon as a test mounts a drawer with cards in it.
    ContextMenu: passthrough,
    ContextMenuContent: passthrough,
    ContextMenuItem: button,
    ContextMenuLabel: passthrough,
    ContextMenuSeparator: passthrough,
    ContextMenuTrigger: passthrough,
    // The local-files panel's own furniture, needed once a test opens that panel.
    Dialog: passthrough,
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogFooter: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    Input: (props: Loose) => React.createElement('input', props),
    ScrollArea: passthrough,
    Separator: passthrough,
    Toggle: button,
    ToggleGroup: passthrough,
    ToggleGroupItem: button,
    Tooltip: passthrough,
    TooltipContent: passthrough,
    TooltipProvider: passthrough,
    TooltipTrigger: passthrough,
    // The orbiter map's drop-up. Unlike the other passthroughs this one HONOURS `open`: the map's
    // whole point is that its cards are absent until you ask for them, so a mock that always rendered
    // the content would hide exactly the regression this file guards (stage artwork leaking back in).
    Popover: ({ open, defaultOpen, onOpenChange, children }: Loose) => {
      const [uncontrolled, setUncontrolled] = React.useState(Boolean(defaultOpen));
      const isOpen = open ?? uncontrolled;
      const setOpen = (next: Loose) => {
        setUncontrolled(next);
        onOpenChange?.(next);
      };
      return React.createElement(PopoverContext.Provider, { value: { isOpen, setOpen } }, children);
    },
    PopoverTrigger: ({ children }: Loose) => {
      const ctx = React.useContext(PopoverContext);
      return React.createElement('div', { onClick: () => ctx?.setOpen(!ctx.isOpen) }, children);
    },
    PopoverContent: ({ children, ...props }: Loose) => {
      const ctx = React.useContext(PopoverContext);
      return ctx?.isOpen ? React.createElement('div', props, children) : null;
    },
    useIsMobileNav: () => mobileNav,
    SideDock,
  };
  // Anything else the lib ships falls back to a passthrough. The studio pulls in the drawer, the
  // card rail and the local-files panel, and between them they touch a long tail of components none
  // of these tests are about — naming each one here would be a list that goes stale every time the
  // lib grows, and a missing name fails as an import error rather than a real assertion.
  return new Proxy(explicit, {
    get: (target, key) =>
      key in target
        ? target[key as keyof typeof target]
        : typeof key === 'string' && /^[A-Z]/.test(key)
          ? passthrough
          : undefined,
    has: () => true,
  });
});

vi.mock('plantasia.space-design/icons', () => ({
  Icon: (props: Loose) => React.createElement('span', props),
  IconProvider: ({ children }: Loose) => React.createElement(React.Fragment, null, children),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia =
    window.matchMedia ||
    ((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
});

afterEach(() => {
  mobileNav = false;
  document.body.innerHTML = '';
});

describe('MultiStageStudio', () => {
  it('mounts a hidden per-stage anchor for each filled stage, without rendering its cover artwork', async () => {
    // The per-stage artwork used to render a real StationTrackCover (image + fallback
    // initial), but it always ended up overlapping some piece of the orbiter's own chrome at one
    // screen size or another. It's now an empty, permanently-hidden anchor div — kept only so it's
    // still this track's MIDI-learn focus target (see the registration test below).
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [
          { title: 'Alpha', image: 'https://example.com/alpha.jpg' },
          { title: 'Zeta', image: null },
        ],
      });
      await Promise.resolve();
    });

    expect(document.querySelector('img[src="https://example.com/alpha.jpg"]')).toBeNull();
    const anchor = document.getElementById('pm-collection-focus-track-0');
    expect(anchor).toBeTruthy();
    expect(anchor!.style.display).toBe('none');

    await act(async () => mounted.dispose());
  });

  it('opens the orbiter map from the dock monitor, laying out one labelled preview per stage, and focuses the position you tap', async () => {
    // The map answers "which card is in which position" without leaving the multi-orbiter view, so it
    // must (a) stay closed until asked, (b) carry a preview + A/B/C/D label per PRESENT stage only, and
    // (c) take you there on tap — the same gesture under a finger as under a pointer.
    const onFocusStage = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [
          { title: 'Alpha', image: 'https://example.com/alpha.jpg' },
          { title: 'Zeta', image: 'https://example.com/zeta.jpg' },
        ],
        onFocusStage,
      });
      await Promise.resolve();
    });

    expect(document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')).toHaveLength(0);

    const monitor = document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]');
    expect(monitor).toBeTruthy();
    await act(async () => {
      monitor!.click();
    });

    const tiles = document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]');
    // One tile per LAYOUT POSITION (the current subtype), empty positions included — that is what
    // makes the map a map of the layout, and why the empty-slot strings exist. Here the layout is
    // two-up, so two tiles.
    expect(tiles).toHaveLength(2);
    expect(tiles[0].textContent).toContain('A');
    expect(tiles[0].textContent).toContain('Alpha');
    expect(tiles[1].textContent).toContain('B');
    expect(tiles[1].querySelector('img[src="https://example.com/zeta.jpg"]')).toBeTruthy();

    await act(async () => {
      tiles[1].click();
    });
    expect(onFocusStage).toHaveBeenCalledWith(1, false, false);
    // Tapping a position closes the map — you asked to go there, not to keep reading it.
    expect(document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')).toHaveLength(0);

    await act(async () => mounted.dispose());
  });

  it('shift-clicking a map position adds it to the selection and KEEPS the map open', async () => {
    // Multi-select in the map is the grid's own gesture, routed through the same additive path
    // (`onFocusStage(i, true)` -> voiceRegistry.toggleSelection). Building a set means several
    // gestures in a row, so unlike a plain click this one must not navigate or close the map.
    const onFocusStage = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 3,
        stageVoiceIds: ['slot-a', 'slot-b', 'slot-c'],
        stageEntries: [{ title: 'Alpha' }, { title: 'Zeta' }, { title: 'Gamma' }],
        onFocusStage,
      });
      await Promise.resolve();
    });

    await act(async () => {
      document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click();
    });
    const tiles = document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]');
    expect(tiles).toHaveLength(3);

    await act(async () => {
      tiles[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    });
    expect(onFocusStage).toHaveBeenCalledWith(2, true, false);
    // Still open, and no navigation happened (a plain focus is not additive).
    expect(document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')).toHaveLength(3);
    expect(onFocusStage).toHaveBeenCalledTimes(1);

    await act(async () => mounted.dispose());
  });

  it('never paints from a bare hover once the press has ended off the map', async () => {
    // The pointerup can land somewhere this container never hears about — the popover's padding ring,
    // or outside the window. If the session stayed open, every later mouse MOVE across the map would
    // keep painting with no button held, silently rescoping the realm's selection (which retargets
    // camera / sensors / keyboard). A move with no buttons must close the session instead.
    const onFocusStage = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 3,
        stageVoiceIds: ['slot-a', 'slot-b', 'slot-c'],
        stageEntries: [{ title: 'Alpha' }, { title: 'Zeta' }, { title: 'Gamma' }],
        onFocusStage,
      });
      await Promise.resolve();
    });
    await act(async () => {
      document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click();
    });

    const tiles = [...document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')];
    const container = tiles[0].parentElement;
    // jsdom has no layout, so the map's hit-test needs a stand-in: x IS the tile index here.
    const originalElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = (x) => tiles[x] ?? null;
    const move = (x: number, buttons: Loose) =>
      container!.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, pointerId: 3, clientX: x, clientY: 0, buttons }),
      );

    await act(async () => {
      container!.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerId: 3, button: 0, isPrimary: true, clientX: 1, clientY: 0, buttons: 1 }),
      );
      move(1, 1); // arms on the position it went down on
      move(2, 1); // a real drag: paints both
    });
    // Both, in drag order. (Position 0 is deliberately left out of the drag — it is already the
    // primary, and a paint only ever ADDS, so crossing it would have been a no-op.)
    expect(onFocusStage.mock.calls).toEqual([[1, true, false], [2, true, false]]);

    // The press ends where the container cannot see it — no pointerup arrives here.
    onFocusStage.mockClear();
    await act(async () => {
      move(0, 0);
      move(1, 0);
      move(0, 0);
    });
    expect(onFocusStage).not.toHaveBeenCalled();

    document.elementFromPoint = originalElementFromPoint;
    await act(async () => mounted.dispose());
  });

  it('brackets every position the realm reports as selected, not just the primary', async () => {
    // The shell mirrors the realm's selection SET (setSelectedIndices) so the map can show what a
    // multi-select actually did; without it the gesture would be invisible.
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 3,
        stageVoiceIds: ['slot-a', 'slot-b', 'slot-c'],
        stageEntries: [{ title: 'Alpha' }, { title: 'Zeta' }, { title: 'Gamma' }],
      });
      await Promise.resolve();
    });
    const handle = await mounted!.ready;

    await act(async () => {
      handle.setSelectedIndices([0, 2]);
    });
    await act(async () => {
      document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click();
    });

    const selected = [...document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')].map(
      (el) => el.getAttribute('data-orbiter-map-selected') === 'true',
    );
    expect(selected).toEqual([true, false, true]);

    await act(async () => mounted.dispose());
  });

  it('registers each filled stage\'s ARTWORK (not the letter badge) as a MIDI target scoped to its own track, and unregisters on dispose', async () => {
    const registerMidiTarget = vi.fn();
    const unregisterMidiTarget = vi.fn();
    const onFocusStage = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 3,
        stageVoiceIds: ['slot-a', null, 'slot-c'],
        stageEntries: [
          { title: 'Alpha', image: null },
          null,
          { title: 'Gamma', image: null },
        ],
        // A mapping means "select THIS TRACK" — scoped to that track's own real
        // orbiter under one fixed componentId, never a slot letter or a collection-wide anchor.
        focusMidiPersistenceIds: ['orbiter-a', null, 'orbiter-c'],
        onFocusStage,
        registerMidiTarget,
        unregisterMidiTarget,
      });
      await Promise.resolve();
    });

    expect(registerMidiTarget).toHaveBeenCalledTimes(2);
    expect(registerMidiTarget.mock.calls[0][0]).toMatchObject({
      id: 'pm-collection-focus-track-0',
      componentId: 'collection-focus-track',
      componentType: 'kick',
      scope: 'GLOBAL',
      persistenceScope: { scope: 'orbiter', entityId: 'orbiter-a' },
    });
    expect(registerMidiTarget.mock.calls[1][0]).toMatchObject({
      id: 'pm-collection-focus-track-2',
      componentId: 'collection-focus-track',
      persistenceScope: { scope: 'orbiter', entityId: 'orbiter-c' },
    });
    // The registered element is the artwork thumbnail, not the letter badge.
    expect(registerMidiTarget.mock.calls[0][0].element.id).toBe('pm-collection-focus-track-0');

    registerMidiTarget.mock.calls[0][0].onTrigger();
    expect(onFocusStage).toHaveBeenCalledWith(0, false, true);

    await act(async () => mounted.dispose());
    expect(unregisterMidiTarget).toHaveBeenCalledWith('pm-collection-focus-track-0');
    expect(unregisterMidiTarget).toHaveBeenCalledWith('pm-collection-focus-track-2');
  });

  it('registers the collection shell targets (slot focus/add, pager, drawer) under the collection scope', async () => {
    const registerMidiTarget = vi.fn();
    const unregisterMidiTarget = vi.fn();
    const onFocusStage = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [
          { title: 'Alpha', image: null },
          { title: 'Zeta', image: null },
        ],
        onFocusStage,
        onLoadStage: () => {}, // canArrange → the Cards dock button mounts (a shell target)
        registerMidiTarget,
        unregisterMidiTarget,
        shellMidiCollectionId: 'col-1',
      });
      await Promise.resolve();
    });

    const shellCalls = registerMidiTarget.mock.calls
      .map(([binding]) => binding)
      .filter((binding) => binding.persistenceScope?.scope === 'collection');
    // One select chip per stage + the REAL dock buttons: prev + next + Cards drawer.
    // (Additive per-slot targets were dropped on purpose — no 'add' componentIds.)
    expect(shellCalls).toHaveLength(2 + 3);
    expect(shellCalls.some((binding) => binding.componentId.includes('stage-add'))).toBe(false);
    const byComponent = Object.fromEntries(shellCalls.map((binding) => [binding.componentId, binding]));
    expect(byComponent['collection-stage-focus-1']).toMatchObject({
      componentType: 'kick',
      scope: 'GLOBAL',
      persistenceScope: { scope: 'collection', entityId: 'col-1' },
    });
    // Slot select is POSITION-owned: it fires for the stage index regardless of occupant.
    byComponent['collection-stage-focus-2'].onTrigger();
    expect(onFocusStage).toHaveBeenCalledWith(1, false, true);
    // Pager/drawer targets are the REAL dock buttons; slot focus/add are the learn-only chips.
    expect(byComponent['collection-drawer-toggle'].element.tagName).toBe('BUTTON');
    expect(byComponent['collection-drawer-toggle'].element.id).toBe('pm-collection-drawer-toggle');
    expect(byComponent['collection-stage-prev'].element.tagName).toBe('BUTTON');
    expect(byComponent['collection-stage-focus-1'].element.tagName).toBe('SPAN');

    await act(async () => mounted.dispose());
    expect(unregisterMidiTarget).toHaveBeenCalledWith('pm-collection-stage-focus-1');
    expect(unregisterMidiTarget).toHaveBeenCalledWith('pm-collection-drawer-toggle');
  });

  it('registers no shell targets without a shellMidiCollectionId (flag off / no collection)', async () => {
    const registerMidiTarget = vi.fn();
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', null],
        stageEntries: [{ title: 'Alpha', image: null }, null],
        registerMidiTarget,
        unregisterMidiTarget: vi.fn(),
      });
      await Promise.resolve();
    });
    const shellCalls = registerMidiTarget.mock.calls
      .map(([binding]) => binding)
      .filter((binding) => binding.persistenceScope?.scope === 'collection');
    expect(shellCalls).toHaveLength(0);
    expect(document.querySelector('.orb-studio__midi-anchor')).toBeNull();
    await act(async () => mounted.dispose());
  });

  it('keeps the artwork MIDI target registered on mobile, but hides it so it does not cover the panel button', async () => {
    // On mobile the artwork overlay used to sit on top of the panel button. It stays MOUNTED
    // (it is this track's MIDI-learn focus target) but is visually hidden (display:none) — the current
    // track shows in the bottom bar instead.
    mobileNav = true;
    const registerMidiTarget = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 1,
        stageVoiceIds: ['slot-a'],
        stageEntries: [{ title: 'Alpha', image: null }],
        focusMidiPersistenceIds: ['orbiter-collection'],
        registerMidiTarget,
        unregisterMidiTarget: vi.fn(),
      });
      await Promise.resolve();
    });

    expect(registerMidiTarget).toHaveBeenCalledTimes(1);
    const artwork = document.getElementById('pm-collection-focus-track-0');
    expect(artwork).toBeTruthy(); // still in the DOM as the MIDI target
    expect(artwork!.style.display).toBe('none'); // but hidden on mobile

    await act(async () => mounted.dispose());
  });

  it('does not register a MIDI target for a filled stage with no artwork entry yet', async () => {
    const registerMidiTarget = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 1,
        stageVoiceIds: ['slot-a'],
        stageEntries: [null], // occupied, but no entry metadata to show/map yet
        focusMidiPersistenceIds: ['orbiter-a'],
        registerMidiTarget,
        unregisterMidiTarget: vi.fn(),
      });
      await Promise.resolve();
    });

    expect(registerMidiTarget).not.toHaveBeenCalled();

    await act(async () => mounted.dispose());
  });

  it('does not re-register focus MIDI targets on an unrelated state push (occupancy + owning orbiter unchanged)', async () => {
    const registerMidiTarget = vi.fn();
    const unregisterMidiTarget = vi.fn();
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 1,
        stageVoiceIds: ['slot-a'],
        stageEntries: [{ title: 'Alpha', image: null }],
        focusMidiPersistenceIds: ['orbiter-a'],
        registerMidiTarget,
        unregisterMidiTarget,
      });
      await Promise.resolve();
    });

    expect(registerMidiTarget).toHaveBeenCalledTimes(1);

    // Simulate the real-world churn: createCollectionApp's pushStudioState hands the studio FRESH
    // array references on every reorder/drag, even when which stage is occupied by which real
    // orbiter hasn't changed at all.
    await act(async () => {
      mounted.update({
        stageVoiceIds: ['slot-a'],
        stageEntries: [{ title: 'Alpha (renamed)', image: null }],
        focusMidiPersistenceIds: ['orbiter-a'],
      });
      await Promise.resolve();
    });

    expect(registerMidiTarget).toHaveBeenCalledTimes(1);
    expect(unregisterMidiTarget).not.toHaveBeenCalled();

    await act(async () => mounted.dispose());
  });

  it('parks every mobile stage BELOW the reserved top-bar strip, including one you come back to', async () => {
    // The mobile pager scrolls its own container. The container reserves the room's score-bar strip as
    // its top padding, and `offsetTop` is measured from the PADDING box — so scrolling to a stage's raw
    // `offsetTop` rolls that strip off the top and parks the orbiter UNDER the bar. Stage one looked
    // right only because arriving there the first time never scrolls; coming back to it did not.
    mobileNav = true;
    const STRIP = 40; // px of reserved score-bar strip
    const STAGE = 600; // px per full-screen stage (viewport minus the strip)
    let mounted: Loose;

    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [{ title: 'Alpha', image: null }, { title: 'Beta', image: null }],
      });
      await Promise.resolve();
    });
    const handle = await mounted!.ready;

    const container = document.querySelector('.multi-stage-studio-scroll');
    const blocks = [...container!.firstElementChild!.firstElementChild!.children];
    expect(blocks).toHaveLength(2);

    // jsdom lays nothing out, so publish the geometry a browser would compute: the strip as the
    // container's top padding, and each stage stacked below it.
    blocks.forEach((block, index) => {
      Object.defineProperty(block, 'offsetTop', { value: STRIP + index * STAGE, configurable: true });
    });
    const realComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
      el === container ? ({ paddingTop: `${STRIP}px` } as CSSStyleDeclaration) : realComputedStyle(el, pseudo),
    );

    // Drive the pager's own rAF tween to its final frame rather than waiting on real frames.
    const frames: Loose[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: Loose) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const settle = () => {
      frames.splice(0).forEach((frame) => frame(0));
      frames.splice(0).forEach((frame) => frame(1000)); // past the 300ms tween: lands on the target
      frames.length = 0;
    };

    await act(async () => {
      handle.focusIndex(1);
    });
    settle();
    expect(container!.scrollTop).toBe(STAGE); // second stage's top at the content edge, not under the bar

    await act(async () => {
      handle.focusIndex(0);
    });
    settle();
    expect(container!.scrollTop).toBe(0); // back to the first stage: the strip is visible again

    vi.unstubAllGlobals();
    await act(async () => mounted.dispose());
  });

describe('the studio reports how it was sized', () => {
  // The splits and the focused stage are the studio's own state, and the app is the only thing that can
  // remember them. What matters is not only THAT they are reported but WHEN: at the settle points, and
  // nowhere else. A drag is a burst of frames and focus moves by itself on every card drop — reporting
  // either as it happened would hand the persist path noise to write.

  /** Mount a resizable two-up studio with a grid a browser would have laid out (jsdom lays out nothing). */
  async function mountResizable(props: Loose) {
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [{ title: 'Alpha', image: null }, { title: 'Beta', image: null }],
        ...props,
      });
      await Promise.resolve();
    });
    const grid = document.querySelector('[data-orbiter-stage-grid]');
    Object.defineProperty(grid, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(grid, 'clientHeight', { value: 1000, configurable: true });
    return mounted;
  }

  /** Drag a divider by `by` pixels along its axis and release. */
  async function dragDivider(ratio: Loose, by: Loose) {
    const divider = document.querySelector(`[data-orbiter-divider="${ratio}"]`);
    const axis = ratio === 'y' ? 'clientY' : 'clientX';
    await act(async () => {
      divider!.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 500 }),
      );
      document.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 500, clientY: 500, [axis]: 500 + by }),
      );
      document.dispatchEvent(new PointerEvent('pointerup'));
    });
  }

  it('reports the split when the divider is RELEASED, not on every frame of the drag', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange });

    const divider = document.querySelector('[data-orbiter-divider="xPrimary"]');
    expect(divider).toBeTruthy();

    await act(async () => {
      divider!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 0 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 600, clientY: 0 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 700, clientY: 0 }));
    });
    // Mid-drag: the stages have already resized on screen, and nothing has been reported.
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => document.dispatchEvent(new PointerEvent('pointerup')));
    expect(onGeometryChange).toHaveBeenCalledTimes(1);
    // Where the drag ENDED (0.5 + 200/1000, snapped to the two-thirds point), not where it passed
    // through — and the same value the stages are showing, snap included.
    //
    // And NOTHING else. This studio opened on no stored layout, so every other field is one nobody has
    // ever set; sending the defaults the stages happen to be showing would file them as choices.
    expect(onGeometryChange.mock.calls[0][0]).toEqual({ splitXPrimary: 2 / 3 });

    await act(async () => mounted!.dispose());
  });

  it('says nothing when a divider is pressed but never moved', async () => {
    // A click on the handle is not a resize. Reporting it would rewrite the whole stored arrangement
    // to say exactly what it already said.
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange });

    await act(async () => {
      document
        .querySelector('[data-orbiter-divider="xPrimary"]')!
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 0 }));
      document.dispatchEvent(new PointerEvent('pointerup'));
    });
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => mounted!.dispose());
  });

  it('carries the splits already on screen through a later report, so one field never erases another', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({
      onGeometryChange,
      savedLayout: { subtype: 2, splitY: 0.3, splitXPrimary: 0.4, splitXSecondary: 0.6, focusedIndex: 1 },
    });

    await dragDivider('xPrimary', 100);
    // The fields the stored layout STATED come along; the panels, which it never mentioned, do not.
    expect(onGeometryChange.mock.calls.at(-1)![0]).toEqual({
      splitY: 0.3,
      splitXPrimary: 0.5,
      splitXSecondary: 0.6,
      focusedIndex: 1,
    });

    await act(async () => mounted!.dispose());
  });


  it('a report that lands MID-DRAG does not carry the size the divider is passing through', async () => {
    // The divider is still under the finger when something else settles — a MIDI stage focus, the Cards
    // toggle. That report used to be built from the live split state, so it wrote a ratio the user was
    // only sweeping past and never let go of. Only settled values are reported now.
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange, onFocusStage: vi.fn() });

    const divider = document.querySelector('[data-orbiter-divider="xPrimary"]');
    await act(async () => {
      divider!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 800, clientY: 0, pointerId: 1 }));
    });

    // Something else settles while the drag is still live.
    await act(async () => document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click());
    await act(async () => document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')[1].click());

    expect(onGeometryChange).toHaveBeenCalledTimes(1);
    expect(onGeometryChange.mock.calls[0][0]).toEqual({ focusedIndex: 1 });
    expect(onGeometryChange.mock.calls[0][0].splitXPrimary, 'the in-flight ratio must not ride along')
      .toBeUndefined();

    await act(async () => mounted!.dispose());
  });

  it("a second finger's release does not settle a drag the first finger is still holding", async () => {
    // Touch-capable desktops: a hand resting on the screen, or a pinch. The stray pointerup used to end
    // the drag, write wherever it had got to, and leave the real finger resizing nothing.
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange });

    const divider = document.querySelector('[data-orbiter-divider="xPrimary"]');
    await act(async () => {
      divider!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 700, clientY: 0, pointerId: 1 }));
      // A different pointer comes and goes.
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: 0, clientY: 0, pointerId: 2 }));
    });
    expect(onGeometryChange, 'the other pointer settled nothing').not.toHaveBeenCalled();

    // The real finger is still in charge, and its own release is the one that counts.
    await act(async () => {
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 900, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: 900, clientY: 0, pointerId: 1 }));
    });
    expect(onGeometryChange).toHaveBeenCalledTimes(1);
    expect(onGeometryChange.mock.calls[0][0].splitXPrimary).toBeGreaterThan(0.75);

    await act(async () => mounted!.dispose());
  });

  it('a CANCELLED drag reports nothing — that size was never let go of', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange });

    const divider = document.querySelector('[data-orbiter-divider="xPrimary"]');
    await act(async () => {
      divider!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 800, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointercancel', { clientX: 800, clientY: 0, pointerId: 1 }));
    });
    expect(onGeometryChange).not.toHaveBeenCalled();

    // And the cancelled drag is really gone: a later stray move must not still be resizing anything.
    await act(async () => {
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 0, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: 200, clientY: 0, pointerId: 1 }));
    });
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => mounted!.dispose());
  });

  it('each report states everything settled SO FAR, so one gesture never erases another', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange, onFocusStage: vi.fn() });

    await dragDivider('xPrimary', 200);
    await act(async () => document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click());
    await act(async () => document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')[1].click());

    // The focus report still carries the split settled a moment earlier — the record is replaced
    // wholesale, so a report that named only the newest field would drop the older one.
    const last = onGeometryChange.mock.calls.at(-1)![0];
    expect(last).toEqual({ splitXPrimary: 2 / 3, focusedIndex: 1 });

    await act(async () => mounted!.dispose());
  });

  it('reports a stage the USER focused', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange, onFocusStage: vi.fn() });

    await act(async () => document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click());
    await act(async () => document.querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')[1].click());

    expect(onGeometryChange).toHaveBeenCalledTimes(1);
    expect(onGeometryChange.mock.calls[0][0]).toMatchObject({ focusedIndex: 1 });

    await act(async () => mounted!.dispose());
  });

  it('says nothing when the REALM reflects its focus back — that happens on every card drop', async () => {
    // The one distinction this seam exists to draw. `setActiveIndex` is the realm saying which voice is
    // active now; the user did not ask for it, and remembering it would remember the last card dropped.
    const onGeometryChange = vi.fn();
    const mounted = await mountResizable({ onGeometryChange });
    const handle = await mounted!.ready;

    await act(async () => handle.setActiveIndex(1));
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => mounted!.dispose());
  });

  it('says nothing for an ADDITIVE click — that builds a selection, it does not move the focused stage', async () => {
    const onGeometryChange = vi.fn();
    const onFocusStage = vi.fn();
    const mounted = await mountResizable({ onGeometryChange, onFocusStage });

    await act(async () => document.querySelector<HTMLElement>('[data-orbiter-map="trigger"]')!.click());
    await act(async () =>
      document
        .querySelectorAll<HTMLElement>('[data-orbiter-map-slot]')[1]
        .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })),
    );

    expect(onFocusStage).toHaveBeenCalledWith(1, true, false);
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => mounted!.dispose());
  });
});

describe('the studio reports what it left showing', () => {
  // The two panels around the stages. Same rule as the splits: report the settle points, never the
  // frames in between — and the whole shape each time, so one field never erases another.

  async function mountWithPanels(props: Loose) {
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: ['slot-a', 'slot-b'],
        stageEntries: [{ title: 'Alpha', image: null }, { title: 'Beta', image: null }],
        // Both are needed for the drawer to exist at all: something to arrange (`onLoadStage`) and
        // cards to arrange (`entries`) — see `canShowDrawer`.
        onLoadStage: () => {},
        entries: [
          { voiceId: 'slot-a', title: 'Alpha', entityType: 'track', trackId: 't-a' },
          { voiceId: 'slot-b', title: 'Beta', entityType: 'track', trackId: 't-b' },
        ],
        ...props,
      });
      await Promise.resolve();
    });
    return mounted;
  }

  /** Enough of a local rail for the panel and its drawer button to exist. */
  const LOCAL_RAIL = {
    enabled: true,
    platform: 'browser',
    copies: false,
    copiedBytes: 0,
    sessionOnly: 0,
    total: 0,
    missing: 0,
    needPermission: 0,
    analysing: null,
    missingEntries: [],
    missingOpen: false,
    onDropFiles: () => {},
    onPickFiles: () => {},
    onAllowAccess: () => {},
    onAction: () => {},
    onSearchFolder: () => {},
    onSetMissingOpen: () => {},
    collectionName: 'Test',
    scopeKey: 'col-1',
    // How THIS MACHINE left the panel, and where a change to it goes. Not the arrangement: the panel
    // shows files only this machine has, so a viewer must never inherit the editor's open panel.
    panelKnown: true,
    panelOpen: false,
    panelWidth: null,
    onPanelChange: () => {},
    onAddToCollection: async () => {},
    onStageEntries: async () => {},
  };

  /** The strip the drawer publishes for everything that has to clear it: 0px closed, its height open. */
  const drawerStrip = () =>
    document.documentElement.style.getPropertyValue('--orbiters-drawer-height');

  it('reports the card drawer being put away, and being brought back', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountWithPanels({ onGeometryChange });

    const toggle = document.getElementById('pm-collection-drawer-toggle');
    expect(toggle).toBeTruthy();

    await act(async () => toggle!.click());
    expect(onGeometryChange.mock.calls.at(-1)![0]).toMatchObject({ drawerOpen: false });

    await act(async () => document.getElementById('pm-collection-drawer-toggle')!.click());
    expect(onGeometryChange.mock.calls.at(-1)![0]).toMatchObject({ drawerOpen: true });

    await act(async () => mounted!.dispose());
  });

  it('opens with the drawer put away when that is how it was left', async () => {
    // `drawerOpen: false` has to survive as a deliberate answer. The drawer shows by default, so a
    // stored `false` that read as "nothing stored" would put the cards back every single reload.
    const mounted = await mountWithPanels({ savedLayout: { subtype: 2, drawerOpen: false } });
    expect(drawerStrip()).toBe('0px');
    await act(async () => mounted!.dispose());
  });

  it('opens with the drawer showing when nothing was ever stored', async () => {
    // The control case: an absent field is not a stored "closed".
    const mounted = await mountWithPanels({ savedLayout: { subtype: 2 } });
    expect(drawerStrip()).toBe(`${DEFAULT_DRAWER_HEIGHT}px`);
    await act(async () => mounted!.dispose());
  });

  it('reports the height the drawer was dragged to, once, when the handle is released', async () => {
    const onGeometryChange = vi.fn();
    const mounted = await mountWithPanels({ onGeometryChange });

    const handle = document.querySelector('[data-orbiter-drawer-resize]');
    expect(handle).toBeTruthy();
    const opts = (y: number) => ({ bubbles: true, cancelable: true, clientX: 0, clientY: y, pointerId: 1 });

    await act(async () => {
      handle!.dispatchEvent(new PointerEvent('pointerdown', opts(500)));
      document.dispatchEvent(new PointerEvent('pointermove', opts(460)));
      document.dispatchEvent(new PointerEvent('pointermove', opts(420)));
    });
    // Mid-drag the drawer has already grown on screen, and nothing has been reported.
    expect(onGeometryChange).not.toHaveBeenCalled();

    await act(async () => document.dispatchEvent(new PointerEvent('pointerup', opts(420))));
    expect(onGeometryChange).toHaveBeenCalledTimes(1);
    // Dragging UP grows the drawer: 80px taller than the default it started at. And only that — the
    // drawer being open is not a thing this person chose, it is where the drawer starts.
    expect(onGeometryChange.mock.calls[0][0]).toEqual({ drawerHeight: DEFAULT_DRAWER_HEIGHT + 80 });

    await act(async () => mounted!.dispose());
  });

  it('opens the drawer at the height it was left', async () => {
    const mounted = await mountWithPanels({ savedLayout: { subtype: 2, drawerHeight: 400 } });
    expect(drawerStrip()).toBe('400px');
    await act(async () => mounted!.dispose());
  });

  it('clamps a stored drawer height that no longer fits rather than opening off-screen', async () => {
    // A size is a pixel measurement and the screen it was set on is not the screen it comes back to.
    const mounted = await mountWithPanels({ savedLayout: { subtype: 2, drawerHeight: 99999 } });
    const applied = Number.parseInt(drawerStrip(), 10);
    expect(applied).toBeLessThanOrEqual(512);
    expect(applied).toBeGreaterThan(0);
    await act(async () => mounted!.dispose());
  });

  it('reports the local-files panel to the FILES, never to the arrangement', async () => {
    // The panel shows files only this machine has. Reported into the arrangement, an editor leaving
    // it open handed every viewer of the collection an open panel over an empty list.
    const onGeometryChange = vi.fn();
    const onPanelChange = vi.fn();
    const mounted = await mountWithPanels({
      onGeometryChange,
      localRail: { ...LOCAL_RAIL, onPanelChange },
    });

    const open = document.querySelector<HTMLElement>('[data-orbiter-local-files-toggle]');
    expect(open, 'the drawer offers a way into the local-files panel').toBeTruthy();

    await act(async () => open!.click());
    expect(onPanelChange.mock.calls.at(-1)![0]).toEqual({ open: true });

    await act(async () =>
      document.querySelector<HTMLElement>('[data-orbiter-local-files-toggle]')!.click(),
    );
    expect(onPanelChange.mock.calls.at(-1)![0]).toEqual({ open: false });

    // ...and the arrangement heard nothing about it at all.
    const reported = onGeometryChange.mock.calls.map(([geometry]) => Object.keys(geometry)).flat();
    expect(reported).not.toContain('localPanelOpen');
    expect(reported).not.toContain('localPanelWidth');

    await act(async () => mounted!.dispose());
  });

  it('opens the local-files panel straight away when that is how THIS MACHINE left it', async () => {
    // Unlike the drawer this one is closed by default, so the stored `true` is the whole feature —
    // and it comes from the local files' own record, not from the collection's arrangement.
    const mounted = await mountWithPanels({
      localRail: { ...LOCAL_RAIL, panelKnown: true, panelOpen: true, panelWidth: 500 },
    });
    expect(document.documentElement.style.getPropertyValue('--orbiters-local-panel')).toBe('500px');
    await act(async () => mounted!.dispose());
  });

  it('stays closed while the local record is still being read, then adopts what it says', async () => {
    // The studio mounts before the stored record has been read, so `panelKnown: false` must read as
    // "not known yet" rather than as a deliberate "closed" — otherwise the panel never comes back.
    const mounted = await mountWithPanels({
      localRail: { ...LOCAL_RAIL, panelKnown: false, panelOpen: false, panelWidth: null },
    });
    expect(document.querySelector('[data-slot="side-dock-handle"]')).toBeFalsy();

    await act(async () =>
      mounted!.update({ localRail: { ...LOCAL_RAIL, panelKnown: true, panelOpen: true, panelWidth: 480 } }),
    );
    expect(document.documentElement.style.getPropertyValue('--orbiters-local-panel')).toBe('480px');
    await act(async () => mounted!.dispose());
  });

  it('reports the width the local-files panel was dragged to, on release only', async () => {
    const onPanelChange = vi.fn();
    const mounted = await mountWithPanels({
      localRail: { ...LOCAL_RAIL, panelKnown: true, panelOpen: true, onPanelChange },
    });

    const edge = document.querySelector('[data-slot="side-dock-handle"]');
    expect(edge).toBeTruthy();
    const opts = (x: number) => ({ bubbles: true, cancelable: true, clientX: x, clientY: 0, pointerId: 1 });

    await act(async () => {
      edge!.dispatchEvent(new PointerEvent('pointerdown', opts(500)));
      edge!.dispatchEvent(new PointerEvent('pointermove', opts(460)));
      edge!.dispatchEvent(new PointerEvent('pointermove', opts(440)));
    });
    expect(onPanelChange).not.toHaveBeenCalled();

    await act(async () => edge!.dispatchEvent(new PointerEvent('pointerup', opts(440))));
    expect(onPanelChange).toHaveBeenCalledTimes(1);
    // Dragging the LEFT edge leftwards widens it: 60px past the default it opened at.
    expect(onPanelChange.mock.calls[0][0]).toEqual({ width: DEFAULT_LOCAL_PANEL_WIDTH + 60 });

    await act(async () => mounted!.dispose());
  });

  it('keeps no copy of the panel width in browser storage — the record is the only one', async () => {
    // It used to live in localStorage, which is a second memory of the same fact: one per browser,
    // invisible to the arrangement, and the two would disagree the moment either changed.
    const mounted = await mountWithPanels({
      localRail: { ...LOCAL_RAIL, panelKnown: true, panelOpen: true },
    });
    const edge = document.querySelector('[data-slot="side-dock-handle"]');
    const opts = (x: number) => ({ bubbles: true, cancelable: true, clientX: x, clientY: 0, pointerId: 1 });
    await act(async () => {
      edge!.dispatchEvent(new PointerEvent('pointerdown', opts(500)));
      edge!.dispatchEvent(new PointerEvent('pointermove', opts(430)));
      edge!.dispatchEvent(new PointerEvent('pointerup', opts(430)));
    });

    expect(Object.keys(window.localStorage).filter((k) => k.includes('local-panel'))).toEqual([]);
    await act(async () => mounted!.dispose());
  });
});

});

describe('a played card leaves the hand exactly once', () => {
  // Playing a second card used to bring every card that had already left back onto the rail to
  // leave a second time — twice over, in fact, because the rail is pushed once when a card is
  // spent and again when its deck finishes loading, and each push re-ran the exit for everything
  // already gone. What was missing is the plainest fact of all: a card is played once, so it
  // leaves once.
  const HAND = ['a', 'b', 'c'];
  const ENTRIES = HAND.map((voiceId) => ({ voiceId, trackId: `t-${voiceId}`, title: voiceId.toUpperCase(), bootable: true }));
  const dealt = () => document.querySelectorAll('.orb-deal');
  const leaving = () => document.querySelectorAll('.orb-deal--out');

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not bring an already-departed card back when the next card is played', async () => {
    vi.useFakeTimers();
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: [null, null],
        stageEntries: [null, null],
        // Both are needed for the drawer to exist at all — see `canShowDrawer`.
        onLoadStage: () => {},
        entries: ENTRIES,
        handSourceIds: HAND,
        handConsumedIds: [],
        loadingSourceIds: [],
      });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(3);

    // Play C. It is spent, but its deck is still loading: the card stays face-up, showing its
    // loader, and nothing is leaving yet.
    await act(async () => {
      mounted.update({ handConsumedIds: ['c'], loadingSourceIds: ['c'] });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(3);
    expect(leaving()).toHaveLength(0);

    // C's deck comes up — now it turns and goes.
    await act(async () => {
      mounted.update({ handConsumedIds: ['c'], loadingSourceIds: [] });
      await Promise.resolve();
    });
    expect(leaving()).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(2);

    // Play A. This is the moment C used to reappear — once here, and once again below.
    await act(async () => {
      mounted.update({ handConsumedIds: ['c', 'a'], loadingSourceIds: ['a'] });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(2);
    expect(leaving()).toHaveLength(0);

    await act(async () => {
      mounted.update({ handConsumedIds: ['c', 'a'], loadingSourceIds: [] });
      await Promise.resolve();
    });
    // Only A is leaving, and C has stayed gone.
    expect(dealt()).toHaveLength(2);
    expect(leaving()).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(1);

    await act(async () => mounted.dispose());
  });

  it('never animates out a card that was already spent before the hand reached this player', async () => {
    // A late joiner is handed a hand with the room's played cards already folded in. Those left
    // before this player arrived: they were never on this rail, and nothing should bring one on
    // just to watch it go — which is what happened on the next push after joining.
    vi.useFakeTimers();
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: [null, null],
        stageEntries: [null, null],
        onLoadStage: () => {},
        entries: ENTRIES,
        handSourceIds: HAND,
        // Arrives already spent, and its deck long finished.
        handConsumedIds: ['c'],
        loadingSourceIds: [],
      });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(2);

    // Any later push — here, another player's card starting to load.
    await act(async () => {
      mounted.update({ handConsumedIds: ['c', 'a'], loadingSourceIds: ['a'] });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(2);
    expect(leaving()).toHaveLength(0);

    await act(async () => mounted.dispose());
  });

  it('lets a re-dealt hand play the same card again', async () => {
    // The record of what has left belongs to ONE hand. A new deal can hand the same card back, and
    // that card must be able to be played and leave on its own account.
    vi.useFakeTimers();
    let mounted: Loose;
    await act(async () => {
      mounted = mountMultiStageStudio({
        rosterLength: 2,
        stageVoiceIds: [null, null],
        stageEntries: [null, null],
        // Both are needed for the drawer to exist at all — see `canShowDrawer`.
        onLoadStage: () => {},
        entries: ENTRIES,
        handSourceIds: HAND,
        handConsumedIds: [],
        loadingSourceIds: [],
      });
      await Promise.resolve();
    });

    await act(async () => {
      mounted.update({ handConsumedIds: ['a'], loadingSourceIds: [] });
      await Promise.resolve();
    });
    // Separate act blocks on purpose: the exit is scheduled by an effect, and advancing the clock
    // in the same block would run the timers before the effect that sets them.
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(2);

    // A NEW hand (a fresh array identity is what a re-deal is), holding A again and nothing spent.
    await act(async () => {
      mounted.update({ handSourceIds: [...HAND], handConsumedIds: [], loadingSourceIds: [] });
      await Promise.resolve();
    });
    expect(dealt()).toHaveLength(3);

    await act(async () => {
      mounted.update({ handConsumedIds: ['a'], loadingSourceIds: [] });
      await Promise.resolve();
    });
    expect(leaving()).toHaveLength(1);

    await act(async () => mounted.dispose());
  });
});
