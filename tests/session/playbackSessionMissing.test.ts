// @vitest-environment jsdom
/**
 * A playback session named on the URL that is not there (expired, or never was) fails as itself, so
 * a framed player can tell its page "not found" rather than standing the default audio in for it.
 */
import { describe, it, expect, vi } from 'vitest';
import { embedErrorCode } from '../../src/embed/orbiterEmbed';

const fetchPlaybackSessionById = vi.fn();
vi.mock('../../src/api/playbackSessionClient', () => ({
  fetchPlaybackSessionById: (...args: unknown[]) => fetchPlaybackSessionById(...args),
}));

async function load(answer: unknown) {
  fetchPlaybackSessionById.mockResolvedValueOnce(answer);
  const { createPlaybackSessionLoader } = await import('../../src/session/playbackSessionLoader');
  const target = new EventTarget();
  const errors: { error?: unknown }[] = [];
  target.addEventListener('orbiters:session-error', (event) => errors.push((event as CustomEvent).detail));
  const loader = createPlaybackSessionLoader({ dataManager: {}, sessionManager: {}, eventTarget: target } as never);
  const result = await loader.loadBySessionId('s1');
  return { result, errors };
}

describe('a playback session that cannot be read', () => {
  it('is not found when the API says it is not there', async () => {
    const { result, errors } = await load({ ok: false, status: 404, session: null });
    expect(result.ok).toBe(false);
    expect(errors).toHaveLength(1);
    expect(embedErrorCode(errors[0].error)).toBe('not-found');
  });

  it('is a failed load otherwise', async () => {
    const { errors } = await load({ ok: false, status: 500, session: null });
    expect(embedErrorCode(errors[0].error)).toBe('load-failed');
  });
});
