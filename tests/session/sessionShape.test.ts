// @vitest-environment jsdom
/**
 * What a session is (an audio, an Orbiter on its own, or nothing that opens) is said once, and the
 * readers that guard on it agree: the config key, the assembler, and the embed's session store.
 */
import { describe, expect, it } from 'vitest';

import { sessionShape } from '../../src/session/sessionShape';
import { Constants } from '../../src/config/Constants';
import { __setClientConfigForTests } from '../../src/api/clientConfig';
import { assembleConfig } from '../../src/api/dataManager/assembler';

/** A case: its name, the ids a session opens with, and the shape they make. */
type Case = readonly [string, { trackId?: string | null; orbiterId?: string; entangledWorldId?: string }, 'track' | 'orbiter' | null];

const CASES: readonly Case[] = [
  ['an audio', { trackId: 't1' }, 'track'],
  ['an audio with its Orbiter', { trackId: 't1', orbiterId: 'o1' }, 'track'],
  ['an Orbiter on its own', { trackId: null, orbiterId: 'o1' }, 'orbiter'],
  ['an Orbiter with a blank track', { trackId: '  ', orbiterId: 'o1' }, 'orbiter'],
  ['a World alone', { entangledWorldId: 'w1' }, null],
  ['nothing', {}, null],
];

describe('what a session is', () => {
  it.each(CASES)('%s', (_name, ids, shape) => {
    expect(sessionShape(ids)).toBe(shape);
  });

  it.each(CASES)('the config key agrees: %s', (_name, ids, shape) => {
    const build = () => Constants.buildConfigKey(ids as { trackId: string });
    if (shape) expect(build).not.toThrow();
    else expect(build).toThrow();
  });

  it.each(CASES.filter(([, , shape]) => !shape))('the assembler refuses what opens nothing: %s', async (_name, ids) => {
    await expect(assembleConfig(ids as never)).rejects.toThrow();
  });
});

describe("the page's session record", () => {
  it('keeps an Orbiter named with its track set to none on its own', async () => {
    const { setOrbiterSession, getOrbiterSession } = await import('../../src/session/orbiterSession');
    setOrbiterSession({ trackId: null, orbiterId: 'o1' });
    expect(getOrbiterSession().requested).toMatchObject({ trackId: null, orbiterId: 'o1' });
  });

  it('puts the default audio under a session that opens nothing', async () => {
    const { setOrbiterSession, getOrbiterSession } = await import('../../src/session/orbiterSession');
    __setClientConfigForTests({ defaults: { trackId: 'platform-audio' } });
    setOrbiterSession({ trackId: null, orbiterId: null });
    expect(getOrbiterSession().requested.trackId).toBe('platform-audio');
  });
});

describe('a playback session', () => {
  it('fails when it names an audio it does not carry, and opens an Orbiter on its own', async () => {
    const { createPlaybackSessionLoader } = await import('../../src/session/playbackSessionLoader');
    const ready: unknown[] = [];
    const failed: unknown[] = [];
    const target = new EventTarget();
    target.addEventListener('orbiters:session-ready', (e) => ready.push((e as CustomEvent).detail));
    target.addEventListener('orbiters:session-error', (e) => failed.push((e as CustomEvent).detail));
    const loader = createPlaybackSessionLoader({ dataManager: { applyResolvedSession: async () => ({}) }, sessionManager: {}, eventTarget: target } as never);
    const orbiterRelease = { orbiterId: 'o1', release: { version: 1 }, metadata: {} };

    await loader.loadFromSnapshot({ trackId: 't1', orbiterRelease }).catch(() => {});
    expect(ready).toHaveLength(0);
    expect(String((failed[0] as { error?: unknown }).error)).toMatch(/missing a valid track release/);

    await loader.loadFromSnapshot({ orbiterRelease }).catch(() => {});
    expect(ready).toHaveLength(1);
  });
});
