// @vitest-environment node
/**
 * A One module's free motion (its fixed rate, `syn.glideHz`) when its voice joins a room: pulled onto
 * the room's phase, never jumped (a pan gain or an all-pass sweep that jumps clicks), and on it within
 * the time the pull allows. Read through the committed wasm's `lfo` (the heard phasor's phase), a
 * block at a time.
 */
import { describe, it, expect } from 'vitest';
import ONE_AUTO_PANNER from '../../../src/audio/modules/engines/faust/generated/oneAutoPanner.js';
import ONE_PHASER from '../../../src/audio/modules/engines/faust/generated/onePhaser.js';
import { createOfflineWorklet, BLOCK } from '../notes/offlineWorklet';
import { PS_TIME_MESSAGE_TYPE } from '../../../src/audio/modules/engines/faust/musicalTime';
import type { FaustArtifact } from '../../../src/audio/modules/engines/faust/faustArtifact';

const SR = 48000;
const ROOM_S = 3600.4321;

/** Signed distance from a to b on the circle, cycles (−½ … ½). */
const gap = (a: number, b: number) => ((((b - a) % 1) + 1.5) % 1) - 0.5;

/** Alone for 1.5 s, then the room's seconds take over: checks every block, returns how far off it joined. */
function joinRoom(artifact: FaustArtifact, amount: number, hz: number) {
  const worklet = createOfflineWorklet(artifact, { sampleRate: SR });
  const name = artifact.dspName;
  const dsp = (worklet.processor as unknown as { fDSPCode: { getParamValue(path: string): number } }).fDSPCode;
  worklet.post({ type: 'param', data: { path: `/${name}/amount`, value: amount }, frame: 0 });
  const time = (sharedSeconds: boolean, secondsOrigin: number) => worklet.post({
    type: PS_TIME_MESSAGE_TYPE,
    message: { epoch: sharedSeconds ? 2 : 1, running: true, positionBeats: 0, beatsPerSec: 2, loop: null, atFrame: worklet.currentFrame, tempoBpm: 120, bar: { n: 4, d: 4 }, secondsOrigin, sharedSeconds },
  });
  // Alone, made 0.3 s after its seconds started.
  time(false, -0.3 * SR);
  const phase: number[] = [];
  const read = (blocks: number) => {
    for (let b = 0; b < blocks; b += 1) { worklet.render(BLOCK); phase.push(dsp.getParamValue(`/${name}/lfo`)); }
  };
  read(Math.round((1.5 * SR) / BLOCK));
  const joined = phase.length;
  time(true, worklet.currentFrame - ROOM_S * SR);
  // The room's phase at block k's last sample (k counted from the start; the room's from the takeover),
  // at the rate to 1/1024 Hz, as every peer counts it.
  const roomHz = Math.round(hz * 1024) / 1024;
  const roomAt = (k: number) => (roomHz * (ROOM_S + ((k - joined + 1) * BLOCK - 1) / SR)) % 1;
  const start = gap(phase[joined - 1], roomAt(joined - 1));
  // As far as the pull brings it at ±½ of its speed, then two seconds of τ 0.25 s.
  const meetS = Math.abs(start) / (0.5 * hz) + 2;
  read(Math.round(((meetS + 1) * SR) / BLOCK));
  const per = (hz * BLOCK) / SR;
  // Past the speed's first glide: every block moves the rate's step, bent at most ±½ of it.
  for (let k = Math.round((0.5 * SR) / BLOCK); k < phase.length; k += 1) {
    const moved = gap(phase[k - 1], phase[k]);
    expect(moved).toBeGreaterThan(0.5 * per - 1e-5);
    expect(moved).toBeLessThan(1.5 * per + 1e-5);
  }
  // On the room's phase from some block on, and held there to the end: when it met it, seconds after the takeover.
  let met = phase.length;
  while (met > joined && Math.abs(gap(phase[met - 1], roomAt(met - 1))) < 5e-4) met -= 1;
  const metS = ((met - joined) * BLOCK) / SR;
  expect(met).toBeLessThan(phase.length - SR / BLOCK);
  expect(metS).toBeLessThan(meetS);
  return { start, metS };
}

describe('a One module alone, then its voice joins a room', () => {
  it('One Auto-panner\'s Drift (0.2 Hz at 100 %): pulled onto the room\'s phase, never jumped', () => {
    const { start } = joinRoom(ONE_AUTO_PANNER as FaustArtifact, 100, 0.2);
    expect(Math.abs(start)).toBeGreaterThan(0.01);
  }, 60_000);

  it('One Phaser\'s Swirl (0.2 Hz at 100 %) and Throb (4 Hz at −50 %): pulled onto the room\'s phase, never jumped', () => {
    for (const [amount, hz] of [[100, 0.2], [-50, 4]]) {
      const { start, metS } = joinRoom(ONE_PHASER as FaustArtifact, amount, hz);
      expect(Math.abs(start)).toBeGreaterThan(0.01);
      // A fast sweep meets it within about two seconds.
      if (hz > 1) expect(metS).toBeLessThan(2);
    }
  }, 60_000);
});
