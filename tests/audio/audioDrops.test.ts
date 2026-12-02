import { describe, expect, it } from 'vitest';

import { DROPS_WINDOW_MS, createAudioDrops } from '../../src/audio/audioDrops';

const contextWith = (stats: { underrunEvents: number; underrunDuration: number } | null) =>
  ({ playbackStats: stats ?? undefined }) as unknown as AudioContext;

describe('createAudioDrops', () => {
  it('reads null where the browser counts no drops, never zero', () => {
    expect(createAudioDrops(() => contextWith(null)).read(0)).toBeNull();
    expect(createAudioDrops(() => null).read(0)).toBeNull();
  });

  it('counts the drops since the oldest sample inside the last minute', () => {
    const stats = { underrunEvents: 5, underrunDuration: 0.1 };
    const drops = createAudioDrops(() => contextWith(stats));
    expect(drops.read(0)).toEqual({ events: 0, ms: 0, overMs: 0 });
    stats.underrunEvents = 8;
    stats.underrunDuration = 0.13;
    expect(drops.read(1000)).toEqual({ events: 3, ms: 30, overMs: 1000 });
    // A minute on, the drops before it fall out of the window.
    expect(drops.read(1000 + DROPS_WINDOW_MS)).toEqual({ events: 0, ms: 0, overMs: DROPS_WINDOW_MS });
  });

  it('starts the window again after a gap longer than a minute, never reaching back past it', () => {
    const stats = { underrunEvents: 0, underrunDuration: 0 };
    const drops = createAudioDrops(() => contextWith(stats));
    drops.read(0);
    stats.underrunEvents = 4;
    stats.underrunDuration = 0.05;
    expect(drops.read(5 * DROPS_WINDOW_MS)).toEqual({ events: 0, ms: 0, overMs: 0 });
  });
});
