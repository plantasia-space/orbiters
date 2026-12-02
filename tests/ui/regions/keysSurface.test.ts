// @vitest-environment jsdom
/**
 * The Keys surface plays from the computer keyboard: A is the first C, and its off carries the id of
 * its on. While it is up it holds its letters from the shortcuts, and leaving it lets them go and
 * ends what it held.
 */
import { act, createElement as h, type FunctionComponent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const tile = { primary: true, isPrimary: () => tile.primary, ownerVoiceId: () => null, isSelected: () => false, subscribe: () => () => {}, cell: () => null, canCloseStage: () => false, subscribeStage: () => () => {}, closeStage: () => {} };
let voice = 'voice-A';
const deck = { tonality: { root: 9, scale: 'minor' as string | null }, listeners: new Set<(r: string) => void>(),
  read: () => ({ tonality: deck.tonality }), subscribe: (l: (r: string) => void) => { deck.listeners.add(l); return () => deck.listeners.delete(l); } };
// No dimension and no chain: its keys read as notes.
const NO_CHAINS = {};
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({
  useEngineVoiceId: () => voice, useEngineTile: () => tile, useEngineDeck: () => deck,
  useEngineDims: () => ({ subscribe: () => () => {}, active: () => null }),
  useEngineModules: () => ({ subscribe: () => () => {}, getChains: () => NO_CHAINS }),
}));
vi.mock('../../../src/ui/react/regions/stageSize', () => ({ useStageSize: () => ({ w: 'wide', h: 'tall', navCollapsed: false }) }));

import { KeysSurface, centredOctave, octavesFor } from '../../../src/ui/react/regions/KeysSurface';
/** The surface's props: it takes none, or marks to show. */
type KeysProps = NonNullable<Parameters<typeof KeysSurface>[0]>;
import { subscribeSurfaceNotes, type SurfaceNoteEvent } from '../../../src/input/surfaceNotes';
import { isKeyClaimed } from 'entangled-worlds-orbiters-shared/shortcuts';

const key = (type: 'keydown' | 'keyup', k: string) => window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('KeysSurface', () => {
  let root: Root;
  let host: HTMLDivElement;
  let heard: SurfaceNoteEvent[];
  let off: () => void;

  beforeEach(() => {
    heard = [];
    off = subscribeSurfaceNotes((e) => heard.push(e));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(h(KeysSurface)));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    off();
  });

  it('shows the notes reaching it from elsewhere (the piano roll, MIDI in) as held, sending none of them', () => {
    act(() => root.render(h(KeysSurface as FunctionComponent<KeysProps>, { marks: { held: [60, 64] } })));
    const held = [...host.querySelectorAll('[data-held]')].map((el) => Number(el.getAttribute('data-note')));
    expect(held).toEqual([60, 64]);
    expect(heard).toEqual([]);
  });

  it('plays A as the first C (C2 = 48) and pairs its off by id', () => {
    act(() => key('keydown', 'a'));
    act(() => key('keyup', 'a'));
    expect(heard).toHaveLength(2);
    const [on, release] = heard;
    expect(on).toMatchObject({ type: 'on', pitch: 48, source: 'keyboard', voiceId: 'voice-A', time: 0 });
    expect(on.velocity).toBeCloseTo(96 / 127);
    expect(release).toMatchObject({ type: 'off', pitch: 48, id: on.id, velocity: 0 });
  });

  it('leaves the computer keyboard to the focused Orbiter', () => {
    act(() => root.unmount());
    tile.primary = false;
    root = createRoot(host);
    act(() => root.render(h(KeysSurface)));
    act(() => key('keydown', 'a'));
    expect(heard).toEqual([]);
    expect(isKeyClaimed({ key: 'j', metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
    tile.primary = true;
  });

  it('sends the off to the voice that played the on, even after the focus moved', () => {
    act(() => key('keydown', 'a'));
    voice = 'voice-B';
    act(() => root.render(h(KeysSurface)));
    act(() => key('keyup', 'a'));
    expect(heard.map((e) => e.voiceId)).toEqual(['voice-A', 'voice-A']);
    voice = 'voice-A';
  });

  it("marks the Orbiter's key and scale, and follows it when it changes", () => {
    const root = () => [...host.querySelectorAll('[data-slot="keys-root"]')].map((el) => (el.parentElement as HTMLElement).dataset.note);
    expect(root()).toEqual(['57', '69']); // A3, A4: A minor
    act(() => {
      deck.tonality = { root: 0, scale: 'major' };
      deck.listeners.forEach((l) => l('tonality'));
    });
    expect(root()).toEqual(['48', '60', '72']);
    act(() => {
      deck.tonality = { root: 0, scale: null };
      deck.listeners.forEach((l) => l('tonality'));
    });
    expect(root()).toEqual([]);
    deck.tonality = { root: 9, scale: 'minor' };
  });

  it('moves up an octave with X', () => {
    act(() => key('keydown', 'x'));
    act(() => key('keydown', 's'));
    expect(heard[0]).toMatchObject({ type: 'on', pitch: 62 });
  });

  it('claims its letters while up, and on leaving releases them and ends held notes', () => {
    expect(isKeyClaimed({ key: 'j', metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    act(() => key('keydown', 'd'));
    act(() => root.unmount());
    expect(heard.map((e) => e.type)).toEqual(['on', 'off']);
    expect(heard[1].id).toBe(heard[0].id);
    expect(isKeyClaimed({ key: 'j', metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
    root = createRoot(host); // for afterEach
  });
});

describe('how much keyboard', () => {
  it('shows the whole octaves that fit, never more than C-1 to C7', () => {
    expect(octavesFor(200)).toBe(1);
    expect(octavesFor(60 + 2 + 22 + 7 * 22 * 3)).toBe(3); // beside the wheels
    expect(octavesFor(4000)).toBe(8);
  });

  it('centres a narrow keyboard on middle C, and shows all eight from C-1', () => {
    expect(centredOctave(2)).toBe(2); // C2 – C4
    expect(centredOctave(3)).toBe(2); // C2 – C5
    expect(centredOctave(8)).toBe(-1); // C-1 – C7
  });
});
