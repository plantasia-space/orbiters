/**
 * @file transport/index.ts
 * @description The orbiters transport — a thin adapter over the shared package's seconds-first
 *              `Transport` (`entangled-worlds-orbiters-shared/clock`, the single tested time core).
 *
 * There is ONE transport concept, owned by the shared package (decision 006). This adapter maps the
 * play-state / position / loop surface AudioEngineAdapter relies on onto that Transport, backed by the
 * audio-clock `ClockBackend` (`createAudioClockBackend`). Orbiters uses the transport purely as a
 * position machine — audio is scheduled by the players against `audioNow()`, never routed through the
 * transport's look-ahead scheduler — so `positionSec()` is read straight off the audio clock and the
 * scheduler/`tick()` path stays dormant.
 *
 * Tempo is NOT a transport concern: the master tempo is owned by `SyncCoordinator` (`get bpm()`); this
 * transport neither stores nor mirrors bpm.
 */
import { Transport } from 'entangled-worlds-orbiters-shared/clock';
import { createAudioClockBackend } from './audioClockBackend';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/** The shortest loop this transport will hold. Exported because the adapter mirrors its loop here and
 *  has to know what a mirrored range will come back as — one definition, not a copy on each side. */
export const TRANSPORT_MIN_LOOP_MS = 20;

export class TransportController {
  declare loopEndSeconds: number;
  declare loopStartSeconds: number;
  declare _transport: Loose;
  declare audioPort: Loose;
  constructor() {
    this.audioPort = null;
    this._transport = null;
    // Loop range echoed back for AudioEngineAdapter's idempotence checks (seconds).
    this.loopStartSeconds = 0;
    this.loopEndSeconds = 0;
  }

  async init({ audioPort }: { audioPort?: Loose } = {}) {
    this.audioPort = audioPort;
    if (!this.audioPort) {
      throw new Error('[Transport] an audio port (clock + unlock) is required.');
    }
    // A fresh Transport per init: paused at 0, no loop, rate 1 — the seconds-first position machine.
    this._transport = new Transport(createAudioClockBackend(this.audioPort));
    this.loopStartSeconds = 0;
    this.loopEndSeconds = 0;
  }

  get isRunning() {
    return this._transport?.playing === true;
  }

  get isLooping() {
    return this._transport?.loopEnabled === true;
  }

  async start() {
    if (!this._transport) return;
    if (this._transport.playing) return;
    await this.audioPort.start(); // unlock the audio context
    this._transport.play();
  }

  async pause() {
    if (!this._transport) return;
    this._transport.pause();
  }

  async stop() {
    if (!this._transport) return;
    this._transport.pause();
    this._transport.seekSec(0);
  }

  async seek(ms: number) {
    if (!this._transport) return;
    this._transport.seekSec(Math.max(0, ms / 1000));
  }

  // Loop API — seconds-first, mirroring the old ms→seconds contract (min 20ms window).
  setLoopRange(startMs: Loose, endMs: Loose) {
    if (!this._transport) return;
    const startSec = Math.max(0, (startMs || 0) / 1000);
    const endSec = Math.max(startSec + (TRANSPORT_MIN_LOOP_MS / 1000), (endMs || 0) / 1000);
    this.loopStartSeconds = startSec;
    this.loopEndSeconds = endSec;
    this._transport.setLoopSec({ startSec, endSec });
  }

  clearLoop() {
    if (!this._transport) return;
    this._transport.setLoopSec(null);
  }

  getCurrentTimeMs() {
    return this._transport ? this._transport.positionSec() * 1000 : 0;
  }

  // Alias expected by UI/adapter
  getCurrentPositionMs() {
    return this.getCurrentTimeMs();
  }
}
