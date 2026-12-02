/**
 * Musical time on the audio thread, in a real browser.
 *
 * Runs the throwaway test module (a synced tremolo and a click on every step) through the Studio's
 * own inserts and the voice's musical-time feed, against a minimal transport, and measures:
 *
 * - **Click timing:** a recorder worklet finds where each click starts, to the sample, and compares
 *   it with the frame the transport message says the step is on. This is the anchor layer end to
 *   end: message → per-block anchor → `ps_time.lib` → sound.
 * - **The clocks:** `audioNow()` against `currentTime` (the lookahead every player schedules
 *   ahead by), how coarsely `currentTime` moves, and the audio clock's drift against
 *   `performance.now()` (the clock the in-tab shared pulse runs on), from `getOutputTimestamp()`.
 *
 * Results land on the page and in `window.__timeHarness`.
 */
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from 'plantasia.space-design/react';
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';

import faustTestTimeModule from '../../audio/modules/audio-effects/faustTestTime/latest';
import { createModuleInserts } from '../../audio/modules/engines/faust/moduleInserts';
import { getAudioContext } from '../../audio/audioContextBoot';
import { audioNow, unlockAudio, LOOKAHEAD_SEC } from '../../audio/nativeAudio';
import { createMusicalTimeFeed, type MusicalTimeFeed, type MusicalTimeReading } from '../../audio/modules/engines/faust/musicalTimeFeed';
import { beatsAt, type TransportMessage } from '../../audio/modules/engines/faust/musicalTime';
import '../../ui/catalogFonts';

declare global {
  interface Window { __timeHarness?: Record<string, unknown> }
}

/** Posts the first frame of each block whose output rises above a threshold (a click's onset). */
const RECORDER = `registerProcessor('ps-onset-recorder', class extends AudioWorkletProcessor {
  constructor() { super(); this.quiet = true; }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    for (let i = 0; i < x.length; i++) {
      const loud = Math.abs(x[i]) > 1e-3;
      if (loud && this.quiet) this.port.postMessage(currentFrame + i);
      if (loud) this.quietFor = 0; else this.quietFor = (this.quietFor || 0) + 1;
      this.quiet = !loud && this.quietFor > 2400;
      if (loud) this.quiet = false;
    }
    return true;
  }
});`;

/** A voice's transport, as small as it gets: a position that runs at a tempo from a moment. */
class MiniTransport {
  running = false;
  beatsAtAnchor = 0;
  anchorSec = 0;
  bpm = 120;
  beats(now = audioNow()): number {
    return this.running ? this.beatsAtAnchor + (now - this.anchorSec) * (this.bpm / 60) : this.beatsAtAnchor;
  }
  set(changes: Partial<Pick<MiniTransport, 'running' | 'bpm'>> & { to?: number }): void {
    const now = audioNow();
    this.beatsAtAnchor = changes.to ?? this.beats(now);
    this.anchorSec = now;
    if (changes.running !== undefined) this.running = changes.running;
    if (changes.bpm !== undefined) this.bpm = changes.bpm;
  }
  reading(): MusicalTimeReading {
    return { running: this.running, beats: this.beats(), beatsPerSec: this.bpm / 60, tempoBpm: this.bpm, loop: null, bar: { n: 4, d: 1 } };
  }
}

interface Clock { lookaheadMs: number[]; stepMs: number; driftPpm: number | null; samples: number }

async function measureClocks(raw: AudioContext, seconds: number): Promise<Clock> {
  const lookahead: number[] = [];
  const steps: number[] = [];
  let last = raw.currentTime;
  const first = raw.getOutputTimestamp();
  const end = performance.now() + seconds * 1000;
  let samples = 0;
  while (performance.now() < end) {
    await new Promise((done) => setTimeout(done, 1));
    samples += 1;
    lookahead.push((audioNow(raw) - raw.currentTime) * 1000);
    if (raw.currentTime !== last) {
      steps.push((raw.currentTime - last) * 1000);
      last = raw.currentTime;
    }
  }
  const lastStamp = raw.getOutputTimestamp();
  const audio = (lastStamp.contextTime ?? 0) - (first.contextTime ?? 0);
  const wall = ((lastStamp.performanceTime ?? 0) - (first.performanceTime ?? 0)) / 1000;
  steps.sort((a, b) => a - b);
  return {
    lookaheadMs: [Math.min(...lookahead), Math.max(...lookahead)],
    stepMs: steps[Math.floor(steps.length / 2)] ?? 0,
    driftPpm: wall > 0 ? ((audio - wall) / wall) * 1e6 : null,
    samples,
  };
}

function Harness() {
  const [log, setLog] = useState<string[]>([]);
  const [errors, setErrors] = useState<number[]>([]);
  const [clock, setClock] = useState<Clock | null>(null);
  const transport = useRef(new MiniTransport());
  const feed = useRef<MusicalTimeFeed | null>(null);
  /** Every message sent, so a click is judged by the one in force on its frame (they land ahead). */
  const sent = useRef<TransportMessage[]>([]);
  const say = (line: string) => setLog((lines) => [...lines.slice(-12), line]);

  async function start() {
    say('starting…');
    const raw = getAudioContext()!;
    await unlockAudio(raw);
    say(`context ${raw.state}`);
    feed.current = createMusicalTimeFeed({
      nowSec: () => audioNow(raw), sampleRate: () => raw.sampleRate, read: () => transport.current.reading(),
    });
    const inserts = createModuleInserts({ context: raw, resolve: () => faustTestTimeModule, musicalTime: feed.current });
    say('building the unit…');
    await inserts.sync([{ slotId: 'time', moduleId: faustTestTimeModule.id, params: { rate: '1/4', depth: 0, click: 0 } }]);
    // A connected, silent input: the unit renders only while its input is wired.
    const silence = raw.createConstantSource();
    silence.offset.value = 0;
    silence.start();
    silence.connect(inserts.stage.input as AudioNode);
    const url = URL.createObjectURL(new Blob([RECORDER], { type: 'text/javascript' }));
    await raw.audioWorklet.addModule(url);
    const recorder = new AudioWorkletNode(raw, 'ps-onset-recorder');
    (inserts.stage.output as AudioNode).connect(recorder);
    (inserts.stage.output as AudioNode).connect(raw.destination);
    recorder.port.onmessage = (event: MessageEvent<number>) => {
      const m = [...sent.current].reverse().find((message) => message.atFrame <= event.data) ?? null;
      if (!m?.running) return;
      // The step the click belongs to: the nearest quarter note to where the transport says it is.
      const beat = Math.round(beatsAt(m, event.data, raw.sampleRate));
      const expected = m.atFrame + ((beat - m.positionBeats) * raw.sampleRate) / m.beatsPerSec;
      const error = event.data - expected;
      setErrors((all) => [...all, error]);
      say(`click at frame ${event.data}, beat ${beat}: ${error.toFixed(2)} samples from the step`);
    };
    sent.current.push(feed.current.current() as TransportMessage);
    window.__timeHarness = { feed: feed.current, transport: transport.current, inserts, raw };
    say(`running at ${raw.sampleRate} Hz, lookahead ${(LOOKAHEAD_SEC * 1000).toFixed(0)} ms`);
  }

  const act = (label: string, change: Parameters<MiniTransport['set']>[0], jump: boolean) => () => {
    transport.current.set(change);
    feed.current?.update({ jump });
    const m = feed.current?.current();
    if (m) sent.current.push(m);
    say(label);
  };

  const worst = errors.length ? Math.max(...errors.map(Math.abs)) : null;
  return (
    <div style={{ padding: 24, display: 'grid', gap: 12, maxWidth: 720 }}>
      <h1 style={{ margin: 0 }}>Musical time harness</h1>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button onClick={() => { start().catch((error) => say(`start failed: ${String(error)}`)); }}>Start audio</Button>
        <Button onClick={act('play', { running: true }, false)}>Play</Button>
        <Button onClick={act('pause', { running: false }, true)}>Pause</Button>
        <Button onClick={act('stop', { running: false, to: 0 }, true)}>Stop</Button>
        <Button onClick={act('seek to beat 32.1', { to: 32.1 }, true)}>Seek</Button>
        <Button onClick={act('tempo 90', { bpm: 90 }, false)}>90 BPM</Button>
        <Button onClick={act('tempo 140', { bpm: 140 }, false)}>140 BPM</Button>
        <Button onClick={() => { void measureClocks(getAudioContext()!, 20).then(setClock); }}>
          Measure clocks (20 s)
        </Button>
      </div>
      <div data-testid="clicks">
        clicks: {errors.length}; worst {worst === null ? '—' : `${worst.toFixed(2)} samples`}
      </div>
      <pre data-testid="clock">{clock ? JSON.stringify(clock, null, 2) : 'clocks: not measured'}</pre>
      <pre data-testid="log">{log.join('\n')}</pre>
    </div>
  );
}

createRoot(document.getElementById('time-harness-root')!).render(<StrictMode><Harness /></StrictMode>);
