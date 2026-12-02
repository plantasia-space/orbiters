/** The frame's endpoints around createChain: sources, transport and a −1 dB limiter. */
import { createChain, type ChainSlot, type ModuleChainCore } from '../../modules/chain';
import { getAudioContext } from '../../audio/audioContextBoot';
import { createLimiter } from '../../audio/nativeNodes';
import { createMusicalTimeFeed, type MusicalTimeReading } from '../../audio/modules/engines/faust/musicalTimeFeed';
import { clipProgram } from '../../audio/modules/engines/faust/clipPlayer';
import { instrumentEntry } from '../../audio/samples/sampleLibrary';
import { instrumentLoad, onInstrumentLoads } from '../../audio/samples/instrumentLoads';
import { MODULE_CATALOG } from '../../audio/modules/catalog';
import { SOURCE_TEMPO, type NoteSource } from './sources';
import { createEmbedTrack, type EmbedTrack } from './trackSource';

export interface EmbedEngine {
  load(): Promise<void>;
  chain(): ModuleChainCore | null;
  playNotes(source: NoteSource): Promise<void>;
  playBuffer(buffer: AudioBuffer, trimDb?: number): Promise<void>;
  playNative(kind: 'tone' | 'hits'): void;
  track(): EmbedTrack | null;
  stop(): void;
  sleep(): void;
  dispose(): void;
}

/** `bank`: the URL's `bank:` keys (`set`), written on the chain's LFO bank once (`chainSlots` leaves them out of the slots). */
export function createEmbedEngine(slots: readonly ChainSlot[], context = getAudioContext()!, bank: Readonly<Record<string, string>> = {}): EmbedEngine {
  const instrument = slots.find((slot) => MODULE_CATALOG.get(slot.moduleId)?.kind === 'instrument');
  const definition = instrument ? MODULE_CATALOG.get(instrument.moduleId)! : null;
  const host = definition && 'host' in definition ? definition.host : null;
  let startedAt: number | null = null;
  const reading = (): MusicalTimeReading => ({ running: startedAt !== null, beats: startedAt === null ? 0 : Math.max(0, context.currentTime - startedAt) * SOURCE_TEMPO / 60, beatsPerSec: SOURCE_TEMPO / 60, tempoBpm: SOURCE_TEMPO, loop: null, bar: { n: 4, d: 4 }, outputLatencySec: context.outputLatency || 0 });
  const time = createMusicalTimeFeed({ nowSec: () => context.currentTime, sampleRate: () => context.sampleRate, read: reading });
  const limiter = createLimiter(context, -1); limiter.connect(context.destination);
  const trim = context.createGain();
  let chain: ModuleChainCore | null = null;
  let sourceChain: ModuleChainCore | null = null;
  const track = host ? createEmbedTrack(context) : null;
  const listen = context.createAnalyser(); limiter.connect(listen);
  const active = new Set<AudioScheduledSourceNode>();
  let hits: ReturnType<typeof setInterval> | null = null;
  let sleepTimer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;
  let disposed = false;
  let trackRuns = Promise.resolve();
  const waiting = new Set<() => void>();
  function awake() { if (sleepTimer) clearInterval(sleepTimer); sleepTimer = null; }
  function halt() {
    generation += 1;
    if (hits) clearInterval(hits); hits = null;
    for (const node of active) { try { node.stop(); } catch { /* already ended */ } node.disconnect(); }
    active.clear(); chain?.setClip(null); chain?.allNotesOff(); sourceChain?.setClip(null); sourceChain?.allNotesOff(); track?.stop();
    startedAt = null; time.update({ jump: true }); waiting.forEach((wake) => wake());
  }
  function run() { awake(); startedAt = context.currentTime; time.update({ jump: true }); }
  function stop() {
    if (disposed) return;
    halt(); awake();
    const samples = new Float32Array(listen.fftSize); let quiet = 0;
    sleepTimer = setInterval(() => {
      listen.getFloatTimeDomainData(samples);
      quiet = samples.every((sample) => Math.abs(sample) < 1e-5) ? quiet + 1 : 0;
      if (quiet >= 4) { awake(); void context.suspend(); }
    }, 250);
  }
  async function samplesReady(core: ModuleChainCore, dimension: string, mine: number) {
    const sampleSlot = core.slots.find((slot) => MODULE_CATALOG.get(slot.moduleId)?.manifest.assets?.some((asset) => asset.kind === 'sampleInstrument'));
    if (!sampleSlot || !instrumentLoad(dimension, sampleSlot.slotId)) return;
    await new Promise<void>((resolve, reject) => {
      let off = () => {};
      const wake = () => {
        const load = instrumentLoad(dimension, sampleSlot.slotId);
        if (disposed || generation !== mine || load?.state === 'ready') { off(); waiting.delete(wake); resolve(); }
        else if (load?.state === 'failed') { off(); waiting.delete(wake); reject(new Error(load.note)); }
      };
      off = onInstrumentLoads(wake); waiting.add(wake); wake();
    });
  }
  function watch(node: AudioScheduledSourceNode) { active.add(node); node.onended = () => { active.delete(node); node.disconnect(); }; }
  return {
    async load() {
      if (disposed) return;
      chain = createChain(context, { modules: slots, set: bank, musicalTime: time, readTime: reading, ...(track ? { hostPorts: track.ports } : {}) });
      await chain.ready;
      if (disposed) return;
      chain.output.connect(trim); trim.connect(limiter);
    },
    chain: () => chain,
    async playNotes(next) {
      if (disposed) return;
      awake(); halt(); const mine = generation;
      if (!chain) return;
      let core = chain;
      if (!instrument) {
        sourceChain?.dispose();
        const ref = next.instrument.assets?.instrument;
        const params = { ...(ref ? (await instrumentEntry(ref)).preset : {}), ...next.instrument.params };
        if (disposed || generation !== mine) return;
        core = createChain(context, { modules: [{ slotId: 'source', ...next.instrument, params }], musicalTime: time, readTime: reading });
        sourceChain = core; await core.ready;
        if (disposed || generation !== mine) return;
        core.output.connect(chain.input);
      }
      await samplesReady(core, core.dimension, mine);
      if (disposed || generation !== mine) return;
      trim.gain.setTargetAtTime(10 ** (next.trimDb / 20), context.currentTime, 0.01);
      core.setClip(next.clip ? clipProgram(next.clip, { dimension: core.dimension }) : null); run();
    },
    async playBuffer(buffer, trimDb = 0) {
      if (disposed) return;
      awake(); halt(); const mine = generation;
      trim.gain.setTargetAtTime(10 ** (trimDb / 20), context.currentTime, 0.01);
      if (track) {
        // A cancelled asynchronous play settles/stops before the next load/play owns the host.
        const play = async () => {
          if (disposed || generation !== mine) return;
          await track.load(buffer); if (disposed || generation !== mine) return;
          run(); await track.play(); if (disposed || generation !== mine) track.stop();
        };
        const next = trackRuns.then(play, play);
        trackRuns = next.catch(() => {});
        await next;
      } else if (chain && !instrument) {
        const node = context.createBufferSource(); node.buffer = buffer; node.loop = true;
        node.connect(chain.input); watch(node); run(); node.start();
      }
    },
    playNative(kind) {
      if (disposed) return;
      awake(); halt(); if (!chain || instrument) return;
      trim.gain.setTargetAtTime(0.5, context.currentTime, 0.01);
      const strike = () => {
        const osc = context.createOscillator(); osc.type = kind === 'tone' ? 'sine' : 'triangle'; osc.frequency.value = kind === 'tone' ? 220 : 261.63;
        const env = context.createGain(); env.gain.value = 1;
        if (kind === 'hits') { env.gain.setValueAtTime(1, context.currentTime); env.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.4); }
        osc.connect(env).connect(chain!.input); watch(osc); osc.onended = () => { active.delete(osc); osc.disconnect(); env.disconnect(); };
        osc.start(); if (kind === 'hits') osc.stop(context.currentTime + 0.45);
      };
      run(); strike(); if (kind === 'hits') hits = setInterval(strike, 1000);
    },
    track: () => track, stop,
    sleep() { if (!disposed) { halt(); awake(); void context.suspend(); } },
    dispose() { if (disposed) return; disposed = true; halt(); awake(); sourceChain?.dispose(); chain?.dispose(); track?.dispose(); time.dispose(); trim.disconnect(); limiter.disconnect(); listen.disconnect(); },
  };
}
