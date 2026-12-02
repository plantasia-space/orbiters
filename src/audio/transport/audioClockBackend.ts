/**
 * The production `ClockBackend` for the shared-package `Transport`: the audio-anchored time source the
 * transport derives its seconds-first position from.
 *
 * The shared `Transport` depends only on the `ClockBackend` contract
 * (`entangled-worlds-orbiters-shared/clock`): `nowSec()` for the current audio time, and `armAt()` to
 * schedule an audio event ahead. Orbiters uses the transport purely as a POSITION / play-state / loop
 * machine — audio is scheduled by the players themselves against the audio clock (see
 * `src/audio/playback/player.ts`), never routed through the transport's look-ahead scheduler. So this
 * backend provides the audio clock (`nowSec` = `audioNow()`, look-ahead included) and an `armAt` that is
 * never exercised in this app. The no-op arm keeps the contract total and honest — if a future need
 * does schedule through the transport, this is the one place a real `node.start(time)` wires in.
 */
import type { ClockBackend } from 'entangled-worlds-orbiters-shared/clock';

/** A cancel handle; false = nothing armed to cancel (orbiters arms nothing). */
const NO_ARM = () => false;

export function createAudioClockBackend(clock: { now(): number }): ClockBackend {
  if (typeof clock?.now !== 'function') {
    throw new Error('[AudioClockBackend] a clock exposing now() is required.');
  }
  return {
    nowSec: () => clock.now(),
    armAt: () => NO_ARM,
  };
}
