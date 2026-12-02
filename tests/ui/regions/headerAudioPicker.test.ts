// @vitest-environment jsdom
/**
 * Play's audio search button: shown only where the audio is the visitor's to choose (an Orbiter
 * opened with no audio named, that plays a track, outside the Studio, a room and an offline session). A pick plays through the
 * running Orbiter; what the search shows as picked is the audio the voice plays.
 */
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineInfo } from '../../../src/ui/react/engine/engineTypes';

const studio = vi.hoisted(() => ({ on: false }));
const playsNoTrack = vi.hoisted(() => ({ value: false }));
const engine = vi.hoisted(() => ({ info: null as unknown }));
const where = vi.hoisted(() => ({ room: false, offline: false }));
vi.mock('../../../src/ui/react/studio/session/studioMode', () => ({ isStudioEnabled: () => studio.on }));
vi.mock('../../../src/room/useRoomLockdown', () => ({ useRoomLockdown: () => where.room }));
vi.mock('../../../src/offline/offlineMode', () => ({ isOfflineReadOnly: () => where.offline }));
vi.mock('../../../src/ui/react/engine/EngineContext', () => ({ useEngineInfo: () => engine.info }));
vi.mock('../../../src/ui/react/PortalContainerProvider', () => ({ usePortalContainer: () => null }));
vi.mock('../../../src/i18n/index', () => ({ getT: () => (key: string) => key }));
// The shared picker, as what it is handed: the caller's button, the audio shown as picked, and a pick.
vi.mock('../../../src/ui/react/studio/shell/PreviewMenu', async () => {
  const { createElement } = await import('react');
  type Props = {
    track: { id: string } | null;
    onPick: (track: { id: string; title: string; imageUrl: string | null } | null) => void;
    trigger: (props: object) => unknown;
    surfaceClassName: string;
  };
  return {
    ModuleAudioPicker: ({ track, onPick, trigger, surfaceClassName }: Props) => createElement('div', { 'data-picker': surfaceClassName, 'data-track': track?.id ?? '' },
      trigger({}) as never,
      createElement('button', { 'data-pick': '', onClick: () => onPick({ id: 't2', title: 'Rain on Tin', imageUrl: null }) })),
  };
});
vi.mock('../../../src/ui/react/studio/session/orbiterApi', () => ({ searchAudios: async () => [] }));

const { HeaderAudioPicker } = await import('../../../src/ui/react/regions/HeaderAudioPicker');

/** A voice's info surface, with the audio it reports settable from the test. */
function fakeInfo({ opensOrbiter = true } = {}) {
  const listeners = new Set<() => void>();
  const state = { trackId: null as string | null };
  const info = {
    trackId: () => state.trackId,
    audio: () => (state.trackId ? { id: state.trackId, title: 'Rain on Tin', imageUrl: null } : null),
    rack: () => null,
    opensOrbiter: () => opensOrbiter,
    playsTrack: () => !playsNoTrack.value,
    playAudio: vi.fn(),
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  } as unknown as EngineInfo;
  const load = (trackId: string | null) => { state.trackId = trackId; listeners.forEach((listener) => listener()); };
  return { info, load };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement;
beforeEach(() => {
  studio.on = false;
  playsNoTrack.value = false;
  where.room = false;
  where.offline = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
});

const render = async (info: EngineInfo) => {
  engine.info = info;
  await act(async () => { root!.render(h(HeaderAudioPicker)); });
};
const button = () => container.querySelector<HTMLButtonElement>('.orbiters-react-ui__header-corner-btn');

describe("play's audio search button", () => {
  it('shows for an Orbiter opened with no audio named, that plays a track', async () => {
    await render(fakeInfo().info);
    expect(button()?.getAttribute('aria-label')).toBe('topBar.audioPicker.chooseAudio');
    expect(button()?.closest('.orbiters-react-ui__header-slot')).not.toBeNull();
  });

  it.each([
    ['in the Studio', () => { studio.on = true; }, {}],
    ['for a voice opened on an audio', () => {}, { opensOrbiter: false }],
    ['for an Orbiter that plays no track', () => { playsNoTrack.value = true; }, {}],
    ['in a room (the decks play the room\'s audio)', () => { where.room = true; }, {}],
    ['in a session running on stored bytes (offline)', () => { where.offline = true; }, {}],
  ])('stays away %s', async (_name, arrange, options) => {
    arrange();
    await render(fakeInfo(options).info);
    expect(button()).toBeNull();
  });

  it('loads the search on the first press, plays a pick and shows the audio the voice plays', async () => {
    const { info, load } = fakeInfo();
    await render(info);
    expect(container.querySelector('[data-picker]')).toBeNull();
    await act(async () => { button()!.click(); });
    const picker = () => container.querySelector<HTMLElement>('[data-picker]')!;
    // In play the dropdown takes play's own surface class, not the Studio's.
    expect(picker().dataset.picker).toBe('dark orbiters-react-ui__audio-picker');
    expect(button()).not.toBeNull();

    await act(async () => { container.querySelector<HTMLButtonElement>('[data-pick]')!.click(); });
    expect(info.playAudio).toHaveBeenCalledWith('t2');
    // Nothing is kept here: until the voice plays it, the search shows no audio.
    expect(picker().dataset.track).toBe('');
    // The pick lands: it is the one shown, and the button stays to change it.
    await act(async () => { load('t2'); });
    expect(picker().dataset.track).toBe('t2');
    expect(button()).not.toBeNull();
    // Whatever loads next is what shows, and none at all once the Orbiter is on its own again.
    await act(async () => { load('t9'); });
    expect(picker().dataset.track).toBe('t9');
    await act(async () => { load(null); });
    expect(picker().dataset.track).toBe('');
  });
});
