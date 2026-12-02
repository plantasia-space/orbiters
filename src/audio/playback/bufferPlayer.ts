/**
 * The buffered track source: an `AudioBufferSourceNode` per start, behind a fade gain, all into one
 * output. What `PlayerPlayback` plays a decoded track through when the time-stretch engine is not
 * available.
 *
 * It keeps the behaviour of the `Tone.Player` it replaces, because `player.ts` was written against it:
 * - every `start` makes a new source with a linear fade-in from `time`;
 * - `stop(time)` starts a linear fade-out AT `time` and ends the source `fadeOut` later;
 * - `onstop` runs once for every source that ends, stopped or run out (`player.ts` counts on that);
 * - a source that will run off the end of the buffer fades out over its last `fadeOut`; a change of
 *   loop or rate while it plays drops that fade if it has not begun, as the end moved (one already
 *   under way finishes, or, if the source now loops, comes back up);
 * - a start at or past the end makes no sound and still ends (one `onstop`), so the caller's
 *   end-of-track handling runs;
 * - loop, loop points and rate reach the sources already playing;
 * - `reverse` reverses the buffer in place (no second copy of a track), from the next start.
 */
import { audioNow, holdParamAt } from '../nativeAudio';

interface Voice {
  source: AudioBufferSourceNode;
  fade: GainNode;
  ended: boolean;
  /** When the fade-in is over: automation before it is the fade-in's. */
  fadedInAt: number;
  /** A fade scheduled at the natural end of the buffer, until loop or rate moves the end. */
  endFade: boolean;
  /** When that end fade begins. */
  endFadeAt: number;
}

export class BufferPlayer {
  readonly context: BaseAudioContext;
  readonly output: GainNode;
  fadeIn: number;
  fadeOut: number;
  onstop: (() => void) | null = null;

  private _buffer: AudioBuffer | null = null;
  private _reverse = false;
  private _loop = false;
  private _loopStart = 0;
  private _loopEnd = 0;
  private _playbackRate = 1;
  private readonly _voices = new Set<Voice>();
  /** The `onstop` of a start at or past the end, until it runs. */
  private _pastEndTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(context: BaseAudioContext, { fadeIn = 0.01, fadeOut = 0.1 }: { fadeIn?: number; fadeOut?: number } = {}) {
    this.context = context;
    this.output = context.createGain();
    this.fadeIn = fadeIn;
    this.fadeOut = fadeOut;
  }

  get buffer(): AudioBuffer | null { return this._buffer; }
  /** A new buffer is forward; set `reverse` after it to flip it. */
  set buffer(buffer: AudioBuffer | null) {
    this._buffer = buffer;
    this._reverse = false;
  }

  /** The buffer's length in seconds, 0 before one is set. */
  get duration(): number { return this._buffer?.duration ?? 0; }

  get loop(): boolean { return this._loop; }
  set loop(loop: boolean) {
    this._loop = Boolean(loop);
    this._voices.forEach((voice) => {
      voice.source.loop = this._loop;
      if (this._loop) this._dropEndFade(voice);
    });
  }

  get loopStart(): number { return this._loopStart; }
  set loopStart(sec: number) {
    this._loopStart = Math.max(0, Number(sec) || 0);
    this._voices.forEach(({ source }) => { source.loopStart = this._loopStart; });
  }

  get loopEnd(): number { return this._loopEnd; }
  set loopEnd(sec: number) {
    this._loopEnd = Math.max(0, Number(sec) || 0);
    this._voices.forEach(({ source }) => { source.loopEnd = this._loopEnd || this.duration; });
  }

  get playbackRate(): number { return this._playbackRate; }
  set playbackRate(rate: number) {
    // Re-applied unchanged after an interruption: the end has not moved, the end fade stays.
    if (rate === this._playbackRate) return;
    this._playbackRate = rate;
    const at = audioNow(this.context);
    this._voices.forEach((voice) => {
      voice.source.playbackRate.setValueAtTime(rate, at);
      this._dropEndFade(voice);
    });
  }

  get reverse(): boolean { return this._reverse; }
  set reverse(reverse: boolean) {
    const next = Boolean(reverse);
    if (next === this._reverse) return;
    this._reverse = next;
    const buffer = this._buffer;
    if (!buffer) return;
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) buffer.getChannelData(channel).reverse();
  }

  /** Start a new source at `time` (audio clock), `offset` seconds into the buffer. */
  start(time: number, offset = 0): void {
    const buffer = this._buffer;
    if (!buffer) throw new Error('[BufferPlayer] no buffer to play.');

    let at = Math.max(0, offset);
    const loopEnd = this._loopEnd || buffer.duration;
    if (this._loop && at >= loopEnd && loopEnd > this._loopStart) {
      at = ((at - this._loopStart) % (loopEnd - this._loopStart)) + this._loopStart;
    }
    const startAt = Math.max(time, this.context.currentTime);
    this._clearPastEndTimer();
    if (at >= buffer.duration) {
      // Nothing left to play: it ends where it would have started.
      this._pastEndTimer = setTimeout(() => {
        this._pastEndTimer = null;
        this.onstop?.();
      }, (startAt - this.context.currentTime) * 1000);
      return;
    }

    const fade = this.context.createGain();
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = this._loop;
    source.loopStart = this._loopStart;
    source.loopEnd = loopEnd;
    source.playbackRate.value = this._playbackRate;
    source.connect(fade).connect(this.output);

    // Silent until it starts: a stop that lands before the start then fades from 0, not from 1.
    fade.gain.value = 0;
    fade.gain.setValueAtTime(0, startAt);
    if (this.fadeIn > 0) fade.gain.linearRampToValueAtTime(1, startAt + this.fadeIn);
    else fade.gain.setValueAtTime(1, startAt);
    const fadedInAt = startAt + Math.max(0, this.fadeIn);
    // Run off the end: fade over the last `fadeOut`, ending where the buffer does.
    const endFade = !this._loop && this.fadeOut > 0;
    let endFadeAt = Infinity;
    if (endFade) {
      const endsAt = startAt + (buffer.duration - at) / Math.max(0.01, this._playbackRate);
      endFadeAt = Math.max(fadedInAt, endsAt - this.fadeOut);
      fade.gain.setValueAtTime(1, endFadeAt);
      fade.gain.linearRampToValueAtTime(0, Math.max(endFadeAt, endsAt));
    }

    const voice: Voice = { source, fade, ended: false, fadedInAt, endFade, endFadeAt };
    source.onended = () => this._end(voice);
    this._voices.add(voice);
    source.start(startAt, at);
  }

  /** Fade every playing source out from `time`, and end each `fadeOut` later. */
  stop(time: number = this.context.currentTime): void {
    const at = Math.max(time, this.context.currentTime);
    this._clearPastEndTimer();
    this._voices.forEach((voice) => {
      const { source, fade } = voice;
      voice.endFade = false;
      const { gain } = fade;
      if (this.fadeOut > 0) {
        holdParamAt(gain, at, this.context.currentTime);
        gain.linearRampToValueAtTime(0, at + this.fadeOut);
      } else {
        gain.setValueAtTime(0, at);
      }
      try { source.stop(at + this.fadeOut); } catch { /* not started or already stopped */ }
    });
  }

  connect(destination: AudioNode): AudioNode {
    return this.output.connect(destination);
  }

  disconnect(destination?: AudioNode): void {
    if (destination) this.output.disconnect(destination);
    else this.output.disconnect();
  }

  dispose(): void {
    this.onstop = null;
    this._clearPastEndTimer();
    this._voices.forEach((voice) => {
      voice.ended = true;
      voice.source.onended = null;
      try { voice.source.stop(); } catch { /* not started */ }
      voice.source.disconnect();
      voice.fade.disconnect();
    });
    this._voices.clear();
    this.output.disconnect();
    this._buffer = null;
  }

  private _end(voice: Voice): void {
    if (voice.ended) return;
    voice.ended = true;
    this._voices.delete(voice);
    voice.source.disconnect();
    voice.fade.disconnect();
    this.onstop?.();
  }

  private _clearPastEndTimer(): void {
    if (this._pastEndTimer === null) return;
    clearTimeout(this._pastEndTimer);
    this._pastEndTimer = null;
  }

  /**
   * The end moved (loop on, a new rate). A fade planned for it that has not begun goes, and the gain
   * stays up. One already under way is not snapped back: without a loop the source is about to end
   * anyway and the fade finishes; with a loop the source plays on, so the gain comes back up over
   * `fadeIn` from where the fade has got to.
   */
  private _dropEndFade(voice: Voice): void {
    if (!voice.endFade) return;
    const now = this.context.currentTime;
    const { gain } = voice.fade;
    if (now < voice.endFadeAt) {
      voice.endFade = false;
      // Past the fade-in's last event, so a fade-in that runs right into the end fade is kept.
      gain.cancelScheduledValues(Math.max(voice.endFadeAt, voice.fadedInAt + 1e-6));
      return;
    }
    if (!this._loop) return;
    voice.endFade = false;
    holdParamAt(gain, now, now);
    gain.linearRampToValueAtTime(1, now + Math.max(0.001, this.fadeIn));
  }
}
