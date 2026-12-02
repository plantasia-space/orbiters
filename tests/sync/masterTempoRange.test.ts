// @vitest-environment jsdom
/**
 * The master tempo holds the transport's range. A deck clamps its own tempo to 1–999 BPM; a master
 * left unclamped (a host's `?tempo=5000`, a peer's `/session/tempo` of 0.01) showed one number while
 * the decks played another, and a near-zero master stretched every quantized start into hours.
 */
import { describe, it, expect } from 'vitest';
import { SyncCoordinator } from '../../src/sync/SyncCoordinator';
import type { SyncAdapter, CoordinatorPulse } from '../../src/sync/SyncCoordinator';
import { TEMPO_MAX_BPM, TEMPO_MIN_BPM } from '../../src/sync/tempoRange';

function makeCoordinator() {
  const proposed: number[] = [];
  const pulse = {
    setTempo(bpm: number) { proposed.push(bpm); },
    onTempoChange() { return () => {}; },
    setEnabled() {},
    dispose() {},
  };
  const coordinator = new SyncCoordinator();
  coordinator.init({ adapter: { onPeerCount: () => {} } as unknown as SyncAdapter, masterBpm: 120, pulse: pulse as unknown as CoordinatorPulse, seedPulse: false });
  return { coordinator, proposed };
}

describe('master tempo range', () => {
  it('clamps a proposal above the range before it reaches the pulse or the mirror', () => {
    const { coordinator, proposed } = makeCoordinator();
    expect(coordinator.setTempo(5000, { sourceType: 'external' })).toBe(true);
    expect(proposed).toEqual([TEMPO_MAX_BPM]);
    expect(coordinator.bpm).toBe(TEMPO_MAX_BPM);
  });

  it('clamps a positive proposal below the range up to the floor', () => {
    const { coordinator, proposed } = makeCoordinator();
    coordinator.setTempo(0.01, { sourceType: 'remote' });
    expect(proposed).toEqual([TEMPO_MIN_BPM]);
    expect(coordinator.bpm).toBe(TEMPO_MIN_BPM);
  });

  it('still refuses a tempo that is not a usable number', () => {
    const { coordinator, proposed } = makeCoordinator();
    expect(coordinator.setTempo(0)).toBe(false);
    expect(coordinator.setTempo(Number.NaN)).toBe(false);
    expect(proposed).toEqual([]);
    expect(coordinator.bpm).toBe(120);
  });

  it('clamps a track tempo seeded at load', () => {
    const { coordinator, proposed } = makeCoordinator();
    coordinator.seedTrackTempo(20_000);
    expect(proposed).toEqual([TEMPO_MAX_BPM]);
    expect(coordinator.bpm).toBe(TEMPO_MAX_BPM);
  });
});
