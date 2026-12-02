// A voice's ports as a host instrument unit sees them, recorded: a transport that answers a tempo
// proposal at once (native 120 BPM, range 20–300) and a source that logs every write.
import type { GrainSettings, HostInstrumentPorts, TrackBackend, TransportSnapshot } from '../../../src/audio/modules/instrumentHost';

const TEMPO_MIN = 20;
const TEMPO_MAX = 300;

export function fakePorts({ backend = 'stretch' as TrackBackend, pinned = false } = {}) {
  let transport: TransportSnapshot = { following: false, followRatio: 1, tempo: 120, driftTrim: 0 };
  const transportListeners = new Set<() => void>();
  const sourceListeners = new Set<() => void>();
  const log = {
    rate: [] as number[], reverse: [] as boolean[], semitones: [] as number[], character: [] as unknown[],
    proposed: [] as number[], routed: [] as (AudioNode | null)[], gain: [] as number[], grains: [] as (GrainSettings | null)[],
  };
  const gain = { setTargetAtTime: (value: number) => void log.gain.push(value) };
  const output = { gain, disconnect: () => undefined } as unknown as GainNode;
  const p: HostInstrumentPorts = {
    audio: { context: { createGain: () => output, currentTime: 0 } as unknown as BaseAudioContext },
    transport: {
      snapshot: () => transport,
      subscribe: (listener) => { transportListeners.add(listener); return () => transportListeners.delete(listener); },
      heldTempo: (bpm) => Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm)),
      proposeTempo: (bpm) => {
        log.proposed.push(bpm);
        const held = Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, bpm));
        // The transport takes it: following, the ratio moves with the tempo (native 120 BPM).
        // The transport answers at once, before proposeTempo returns, as the shared tempo does.
        transport = { ...transport, tempo: held, followRatio: held / 120 };
        transportListeners.forEach((listener) => listener());
        return held;
      },
    },
    source: {
      backend: () => backend,
      speedPinned: () => pinned,
      setRate: (rate) => void log.rate.push(rate),
      setReverse: (reverse) => void log.reverse.push(reverse),
      setSemitones: (semitones) => void log.semitones.push(semitones),
      setCharacter: (character) => void log.character.push(character),
      setGrains: (settings) => void log.grains.push(settings),
      route: (node) => void log.routed.push(node),
      subscribe: (listener) => { sourceListeners.add(listener); return () => sourceListeners.delete(listener); },
    },
  };
  const moveTransport = (next: Partial<TransportSnapshot>) => {
    transport = { ...transport, ...next };
    transportListeners.forEach((listener) => listener());
  };
  const last = <T>(list: T[]) => list[list.length - 1];
  return { p, log, last, moveTransport, setBackend: (next: TrackBackend) => { backend = next; sourceListeners.forEach((l) => l()); } };
}
