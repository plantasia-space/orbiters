// A full, legal v2 rack record used across the rack tests: all three bodies, layered head stage,
// each World dimension ending with its Channel (III's sending to the Moon), a Star with its own main sound rack driving the mixer and a body axis.
import { CHANNEL_SLOT, RACK_SCHEMA_VERSION, defaultLook } from '../../src/rack';
import type {
  AxisKey, AxisMapping, Curve, ModuleKind, ParamValue, ParamValues, RackAxis, RackRecord, RackToggleLine, ResolveKind, ResolveNotes,
} from '../../src/rack';

/** A mapping as a caller may hand it to normalizeRack: the curves may be left out. */
export type RawMapping = Omit<AxisMapping, 'curveLow' | 'curveHigh'> & Partial<Pick<AxisMapping, 'curveLow' | 'curveHigh'>>;
export interface RawAxis {
  value?: number;
  name?: string;
  mappings: RawMapping[];
}
/** A slot before normalization: the id, version and params may be missing. */
export interface RawSlot {
  slotId?: string;
  moduleId: string;
  moduleVersion?: string | null;
  params?: ParamValues;
}
export interface RawDimension {
  id?: string;
  enabled?: boolean;
  sound: { rack: RawSlot[] };
  /** Read defensively; tests hand in devices, looks and old visual racks. */
  visual?: unknown;
  axes: Record<AxisKey, RawAxis>;
  /** Read defensively; tests hand in partial lines. */
  toggles?: unknown[];
}
export interface RawBody {
  dimensions: RawDimension[];
  /** Routing is read defensively; tests feed it malformed stages. */
  routing: { stages: unknown[] };
}
/**
 * The unnormalized record the tests start from and mutate: a legal v2 record (checked against
 * RackRecord in makeRack) whose fields tests may loosen, drop or break before normalizing.
 */
export interface RawRack {
  schemaVersion: number;
  look?: unknown;
  mixer: { params: Record<string, ParamValue> };
  bodies: {
    world: RawBody;
    moon: RawBody | null;
    star: RawBody;
  };
  [extra: string]: unknown;
}

export const KINDS: Record<string, ModuleKind> = {
  'ps.arp': 'midi',
  'ps.steps': 'generator',
  'ps.transpose': 'midi',
  'ps.chords': 'midi',
  'ps.synth': 'instrument',
  'ps.trackPlayer': 'instrument',
  'ps.granular': 'instrument',
  'ps.filter': 'effect',
  'ps.reverb': 'effect',
  'ps.bitcrusher': 'effect',
  'ps.compressor': 'effect',
  'ps.limiter': 'effect',
};

export const resolveKind: ResolveKind = (moduleId) => KINDS[moduleId];

/**
 * What the note modules above do with notes: ps.synth plays notes (polyphony 8 unless stored), ps.chords
 * puts out `size` lanes per lane (3 unless stored), the rest one. The audio player plays no notes.
 */
export const resolveNotes: ResolveNotes = (moduleId, _version, params) => {
  if (moduleId === 'ps.synth') return { kind: 'instrument', polyphony: typeof params.polyphony === 'number' ? params.polyphony : 8 };
  if (moduleId === 'ps.chords') return { kind: 'midi', lanesPerLane: typeof params.size === 'number' ? params.size : 3 };
  const kind = KINDS[moduleId];
  return kind === 'midi' || kind === 'generator' ? { kind, lanesPerLane: 1 } : undefined;
};

const axis = (mappings: AxisMapping[] = []): RackAxis => ({ mappings });
/** A line of toggles at rest, flipping nothing. */
const noToggles = (): RackToggleLine[] => [{ x: { mappings: [] }, y: { mappings: [] }, z: { mappings: [] } }];
const map = (
  module: string,
  parameter: string,
  min: number,
  equilibrium: number,
  max: number,
  curveLow: Curve = 'lin',
  curveHigh: Curve = 'lin',
): AxisMapping => ({
  module, parameter, min, equilibrium, max, curveLow, curveHigh,
});

export function makeRack(): RawRack {
  const rack: RackRecord = {
    schemaVersion: RACK_SCHEMA_VERSION,
    look: defaultLook(),
    mixer: { params: { worldLevel: 0 } },
    bodies: {
      world: {
        dimensions: [
          {
            id: 'I',
            enabled: true,
            toggles: noToggles(),
            sound: {
              rack: [
                { slotId: 'w1', moduleId: 'ps.arp', moduleVersion: '1.0.0', params: { rate: 4 } },
                { slotId: 'w2', moduleId: 'ps.trackPlayer', moduleVersion: '1.0.0', params: {} },
                { slotId: 'w3', moduleId: 'ps.filter', moduleVersion: '1.0.0', params: { mode: 'lowpass', cutoff: 1200 } },
                { slotId: 'u1', ...CHANNEL_SLOT, params: {} },
              ],
            },
            visual: { rack: [], panels: [] },
            axes: {
              x: axis([map('w3', 'cutoff', 200, 1200, 8000, 'exp', 'exp')]),
              y: axis([map('w3', 'resonance', 6, 1, 0.7)]),
              z: axis(),
            },
          },
          {
            id: 'II',
            enabled: true,
            toggles: noToggles(),
            // II plays notes: only dimension I plays the track.
            sound: { rack: [{ slotId: 'w4', moduleId: 'ps.synth', moduleVersion: '1.0.0', params: {} }, { slotId: 'u2', ...CHANNEL_SLOT, params: {} }] },
            visual: { rack: [], panels: [] },
            axes: { x: axis(), y: axis(), z: axis() },
          },
          {
            id: 'III',
            enabled: true,
            toggles: noToggles(),
            sound: {
              rack: [
                { slotId: 'w5', moduleId: 'ps.reverb', moduleVersion: '1.0.0', params: { decay: 3.5 } },
                { slotId: 'u3', ...CHANNEL_SLOT, params: { sendI: -6, tap: 'pre' } },
              ],
            },
            visual: { rack: [], panels: [] },
            axes: { x: axis([map('w5', 'decay', 0.5, 3.5, 12)]), y: axis(), z: axis() },
          },
        ],
        // I + II → III: two layered head racks, one instrument each, into a shared reverb.
        routing: { stages: [['I', 'II'], ['III']] },
      },
      moon: {
        dimensions: [
          {
            id: 'I',
            enabled: true,
            toggles: noToggles(),
            sound: { rack: [{ slotId: 'm1', moduleId: 'ps.reverb', moduleVersion: '1.0.0', params: {} }] },
            visual: { rack: [], panels: [] },
            axes: { x: axis([map('m1', 'decay', 1, 4, 20)]), y: axis(), z: axis() },
          },
        ],
        routing: { stages: [['I']] },
      },
      star: {
        dimensions: [
          {
            id: 'I',
            enabled: true,
            toggles: noToggles(),
            // The main sound rack is the author's: here a compressor into a limiter.
            sound: {
              rack: [
                { slotId: 's1', moduleId: 'ps.compressor', moduleVersion: '1.0.0', params: { makeup: 3, ratio: 4 } },
                { slotId: 's2', moduleId: 'ps.limiter', moduleVersion: '1.0.0', params: {} },
              ],
            },
            visual: { rack: [], panels: [] },
            axes: {
              x: axis([map('mixer', 'moonLevel', 0, 0.5, 1)]),
              y: axis([map('world.I', 'x', 0, 0.5, 1)]),
              z: axis([map('s1', 'threshold', 0, -12, -30)]),
            },
          },
        ],
        routing: { stages: [['I']] },
      },
    },
  };
  // A fresh top-level copy so the record reads as a plain object that may take extra keys (this one has a Star).
  return { ...rack, mixer: { params: { ...rack.mixer.params } }, bodies: { ...rack.bodies, star: rack.bodies.star! } };
}
