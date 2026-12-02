/**
 * The audio clock and the unlock, on the one native `AudioContext` from `audioContextBoot.ts`. The
 * nodes that need no clock (limiter, meter, the param hold) are in `nativeNodes.ts`, re-exported here.
 *
 * ## The clock
 *
 * `audioNow()` is the time every scheduled start, stop and ramp is planned against: the context's
 * `currentTime` plus `LOOKAHEAD_SEC`. The look-ahead is 100 ms, the value the app has always run on
 * (Tone's default, never changed). Rooms, the launch grid and every player schedule against it, so
 * changing it is a room-tested decision of its own, not a refactor.
 */
import { getAudioContext } from './audioContextBoot';
import { holdParamAt } from './nativeNodes';

/** How far ahead of the audio clock everything is scheduled, in seconds. */
export const LOOKAHEAD_SEC = 0.1;

/** The audio clock in seconds, look-ahead included. 0 where there is no context (tests). */
export function audioNow(context: BaseAudioContext | null = getAudioContext()): number {
  return (context?.currentTime ?? 0) + LOOKAHEAD_SEC;
}

/**
 * Resume the context. Called from a gesture, this is the unlock; elsewhere it is a no-op once the
 * context runs. The iOS mute-switch unlock is a separate thing (`SilentAudioUnlock.ts`).
 */
export async function unlockAudio(context: AudioContext | null = getAudioContext()): Promise<void> {
  if (context && context.state !== 'running' && context.state !== 'closed') await context.resume();
}

export { dbToGain, holdParamAt, createLimiter, createRmsMeter } from './nativeNodes';
export type { RmsMeter } from './nativeNodes';

/**
 * A linear ramp to `value` over `rampSec`, starting at `at` (default the audio clock, look-ahead
 * included — as the old Tone `rampTo` did) from wherever the param is at that moment.
 */
export function rampParam(param: AudioParam, value: number, rampSec: number, at = audioNow()): void {
  holdParamAt(param, at, getAudioContext()?.currentTime ?? 0);
  param.linearRampToValueAtTime(value, at + Math.max(0, rampSec));
}

/** What the players and the transport are handed: the clock, the unlock, the context. */
export interface AudioPort {
  readonly context: AudioContext | null;
  now(): number;
  start(): Promise<void>;
  readonly lookAhead: number;
}

export const AUDIO_PORT: AudioPort = Object.freeze({
  get context() { return getAudioContext(); },
  now: () => audioNow(),
  start: () => unlockAudio(),
  lookAhead: LOOKAHEAD_SEC,
});
