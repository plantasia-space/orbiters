// @vitest-environment jsdom
/**
 * The tempo fan: the coordinator must not fan what the pulse refused. Each proposal inside the
 * pulse's epsilon used to clear an exact `!==` and fan the whole deck registry, so the mirror drifted
 * by less than an epsilon per lap and no equality guard downstream ever tripped.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { SyncCoordinator } from '../../src/sync/SyncCoordinator';
import type { SyncAdapter, CoordinatorPulse } from '../../src/sync/SyncCoordinator';
import { TEMPO_EPSILON } from '../../src/sync/pulseClock';
import { voiceRegistry } from '../../src/voice/VoiceRegistry';

type TempoListener = ((detail: { tempoBpm: number; sourceType: string }) => void) | null;

/** A pulse with the real epsilon guard: it refuses (and never re-emits) a sub-epsilon proposal. */
function makePulse(startBpm: number) {
  let tempo = startBpm;
  let onTempo: TempoListener = null;
  return {
    accepted: [] as number[],
    setTempo(bpm: number) {
      if (Math.abs(bpm - tempo) <= TEMPO_EPSILON) return; // the guard the coordinator relies on
      tempo = bpm;
      this.accepted.push(bpm);
      onTempo?.({ tempoBpm: bpm, sourceType: 'manual' });
    },
    onTempoChange(fn: TempoListener) { onTempo = fn; return () => { onTempo = null; }; },
    setEnabled() {},
    dispose() {},
  };
}

function makeCoordinator(startBpm: number) {
  const coordinator = new SyncCoordinator();
  const pulse = makePulse(startBpm);
  coordinator.init({ adapter: { onPeerCount: () => {} } as unknown as SyncAdapter, masterBpm: startBpm, pulse: pulse as unknown as CoordinatorPulse, seedPulse: false });
  return { coordinator, pulse };
}

afterEach(() => {
  voiceRegistry.all().slice().forEach((voice) => voiceRegistry.unregister?.((voice as { voiceId?: string })?.voiceId as string));
});

describe('tempo mirror reconcile', () => {
  it('a sub-epsilon proposal the pulse refused is not fanned to the decks', () => {
    const { coordinator, pulse } = makeCoordinator(120);
    const fanned: number[] = [];
    coordinator.onBpmChange((detail: { bpm: number }) => fanned.push(detail.bpm));

    // Every proposal sits inside the pulse's epsilon of the CURRENT tempo — the shape a tempo
    // fader produces while its anchor holds. A room/collection multiplies a fan by its decks.
    for (let i = 0; i < 40; i += 1) {
      coordinator.setTempo(120 + TEMPO_EPSILON / 2, { sourceType: 'module' });
    }

    expect(pulse.accepted).toEqual([]); // the pulse refused every one …
    expect(fanned).toEqual([]);         // … so the coordinator must not fan them either
    expect(coordinator.bpm).toBe(120);  // and the mirror must not drift
  });

  it('a real tempo move still fans exactly once', () => {
    const { coordinator, pulse } = makeCoordinator(120);
    const fanned: number[] = [];
    coordinator.onBpmChange((detail: { bpm: number }) => fanned.push(detail.bpm));

    coordinator.setTempo(128, { sourceType: 'manual' });

    expect(pulse.accepted).toEqual([128]);
    expect(fanned).toEqual([128]);
    expect(coordinator.bpm).toBe(128);
  });
});
