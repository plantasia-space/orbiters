// The stored rack format: canonical normalization, legality rules and axis ownership. Pure module —
// runs in node with no DOM. Reading records from before schema 5: rackMigration.test.ts.
import { describe, it, expect } from 'vitest';
import {
  CHANNEL_SLOT,
  RACK_SCHEMA_VERSION,
  RACK_ERRORS,
  defaultLook,
  normalizeRack,
  restingRack,
  validateRack,
  findAxisClaim,
  findToggleClaim,
} from '../../src/rack/index';
import type { RackIssue } from '../../src/rack/index';
import { isReservedTarget } from '../../src/rack/targets';
import { makeRack, resolveKind, resolveNotes } from './fixtures';
import type { RawDimension, RawRack } from './fixtures';

const codes = (result: { errors: RackIssue[] }) => result.errors.map((error) => error.code);
/** The Panels a dimension gets when it holds none: one per sound slot, in rack order, on, its screen. */
const freshPanels = (dimension: { sound: { rack: { slotId: string }[] } }) => dimension.sound.rack.map(({ slotId }) => ({ slotId, on: true, show: 'screen' }));
// Every edit keeps the schema version, so normalizeRack always returns a record here.
const edit = (mutate: (raw: RawRack) => void) => {
  const raw = makeRack();
  mutate(raw);
  return normalizeRack(raw)!;
};

describe('normalizeRack', () => {
  it('keeps a legal record intact and is idempotent', () => {
    const rack = normalizeRack(makeRack())!;
    expect(rack.schemaVersion).toBe(RACK_SCHEMA_VERSION);
    expect(Object.keys(rack.bodies)).toEqual(['world', 'moon', 'star']);
    expect(rack.bodies.world.routing.stages).toEqual([['I', 'II'], ['III']]);
    expect(rack.bodies.moon).not.toHaveProperty('send');
    expect(rack.bodies.world.dimensions[2].sound.rack.at(-1)).toEqual({ slotId: 'u3', ...CHANNEL_SLOT, params: { sendI: -6, tap: 'pre' } });
    expect(rack.bodies.star!.dimensions[0].sound.rack.map((slot) => slot.moduleId)).toEqual(['ps.compressor', 'ps.limiter']);
    expect(rack.mixer).toEqual({ params: { worldLevel: 0 } });
    expect(normalizeRack(rack)).toEqual(rack);
  });

  it('is canonical: the same content in a different key order serializes identically', () => {
    const raw = makeRack();
    const shuffled = JSON.parse(JSON.stringify(raw), (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).reverse())
        : value,
    );
    expect(JSON.stringify(normalizeRack(shuffled))).toBe(JSON.stringify(normalizeRack(raw)));
  });

  it('refuses anything it has no path from, including a newer schema', () => {
    expect(normalizeRack({ schemaVersion: 1, stacks: {} })).toBeNull();
    expect(normalizeRack({ schemaVersion: RACK_SCHEMA_VERSION + 1, bodies: {} })).toBeNull();
    expect(normalizeRack(null)).toBeNull();
  });

  it('fills an empty record with the minimum shape, inventing no module or value but the World\'s Channel', () => {
    const rack = normalizeRack({ schemaVersion: RACK_SCHEMA_VERSION })!;
    expect(rack.bodies.world.dimensions).toEqual([
      {
        id: 'I',
        enabled: true,
        sound: { rack: [{ slotId: 'world.I.sound.1', ...CHANNEL_SLOT, params: {} }] },
        visual: { rack: [], panels: [{ slotId: 'world.I.sound.1', on: true, show: 'screen' }] },
        axes: {
          x: { mappings: [] },
          y: { mappings: [] },
          z: { mappings: [] },
        },
        toggles: [{
          x: { mappings: [] },
          y: { mappings: [] },
          z: { mappings: [] },
        }],
      },
    ]);
    expect(rack.bodies.moon).toBeNull();
    expect(rack.bodies.star!.dimensions[0].sound.rack).toEqual([]);
    expect(rack.mixer).toEqual({ params: {} });
    expect(rack.look).toEqual(defaultLook());
  });

  it('drops a mapping whose module left its rack (removing a module clears its mappings)', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].sound.rack.splice(2, 1);
    });
    expect(rack.bodies.world.dimensions[0].axes.x.mappings).toEqual([]);
  });

  it('keeps an axis inside its own dimension: a mapping to another dimension\'s module is dropped', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[1].axes.x.mappings.push({ module: 'w3', parameter: 'cutoff', min: 0, equilibrium: 1, max: 2 });
    });
    expect(rack.bodies.world.dimensions[1].axes.x.mappings).toEqual([]);
  });

  it('routes only enabled dimensions, each once, appending a forgotten one as its own stage', () => {
    const disabled = edit((raw) => {
      raw.bodies.world.dimensions[2].enabled = false;
    });
    expect(disabled.bodies.world.routing.stages).toEqual([['I', 'II']]);

    const forgotten = edit((raw) => {
      raw.bodies.world.routing.stages = [['I', 'I'], ['XX']];
    });
    expect(forgotten.bodies.world.routing.stages).toEqual([['I'], ['II'], ['III']]);
  });

  it('mints unique slot ids when they are missing or duplicated', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[1].sound.rack[0].slotId = 'w1';
      delete raw.bodies.world.dimensions[2].sound.rack[0].slotId;
    });
    const ids = rack.bodies.world.dimensions.flatMap((dimension) => dimension.sound.rack.map((slot) => slot.slotId));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['w1', 'w2', 'w3', 'u1', 'world.II.sound.1', 'u2', 'world.III.sound.1', 'u3']);
  });

  it('never lets a minted id take an explicit id a later slot carries', () => {
    const rack = edit((raw) => {
      const [first, second] = raw.bodies.world.dimensions;
      delete first.sound.rack[0].slotId;
      second.sound.rack[0].slotId = 'world.I.sound.1';
      second.axes.x.mappings = [{ module: 'world.I.sound.1', parameter: 'grain', min: 0, equilibrium: 0.5, max: 1 }];
    });
    const [first, second] = rack.bodies.world.dimensions;
    expect(first.sound.rack[0].slotId).toBe('world.I.sound.2');
    expect(second.sound.rack[0].slotId).toBe('world.I.sound.1');
    expect(second.axes.x.mappings).toHaveLength(1);
  });

  it('is idempotent on messy input too', () => {
    const messy = makeRack();
    messy.bodies.world.dimensions[1].sound.rack[0].slotId = 'w1';
    delete messy.bodies.world.dimensions[2].sound.rack[0].slotId;
    messy.bodies.world.routing.stages = ['I', ['II', 'III', 'II']];
    Object.assign(messy.bodies.world.dimensions[0].axes.x, { value: 4 });
    messy.bodies.moon!.dimensions.push(...([null, { sound: 'nope' }, {}, {}] as unknown as RawDimension[]));
    messy.junk = true;
    const once = normalizeRack(messy)!;
    expect(normalizeRack(JSON.parse(JSON.stringify(once)))).toEqual(once);
    expect(once.bodies.world.dimensions[0].axes.x).not.toHaveProperty('value');
    expect(once).not.toHaveProperty('junk');
  });

  it('ignores a routing stage that is not a list', () => {
    const rack = edit((raw) => {
      raw.bodies.world.routing.stages = ['I', ['I', 'II'], ['III']];
    });
    expect(rack.bodies.world.routing.stages).toEqual([['I', 'II'], ['III']]);
  });

  it('puts a forgotten World dimension I first, its only legal place', () => {
    const rack = edit((raw) => {
      raw.bodies.world.routing.stages = [['II'], ['III']];
    });
    expect(rack.bodies.world.routing.stages).toEqual([['I'], ['II'], ['III']]);
    expect(codes(validateRack(rack, { resolveKind }))).not.toContain(RACK_ERRORS.ROUTING_HEAD);
  });

  it('leaves a World dimension I that was placed elsewhere on purpose where it is', () => {
    const rack = edit((raw) => {
      raw.bodies.world.routing.stages = [['II'], ['I'], ['III']];
    });
    expect(rack.bodies.world.routing.stages).toEqual([['II'], ['I'], ['III']]);
  });

  it('never keeps a slot id that reads as a Star target', () => {
    const rack = edit((raw) => {
      raw.bodies.star.dimensions[0].sound.rack[0].slotId = 'mixer';
      raw.bodies.star.dimensions[0].sound.rack[1].slotId = 'world.I';
    });
    const ids = rack.bodies.star!.dimensions[0].sound.rack.map((slot) => slot.slotId);
    expect(ids).toEqual(['star.I.sound.1', 'star.I.sound.2']);
    // The mixer mapping still means the mixer.
    expect(rack.bodies.star!.dimensions[0].axes.x.mappings[0].module).toBe('mixer');
  });

  it('keeps a Star mapping to a switched-off dimension; it is inert until the dimension returns', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[2].enabled = false;
      raw.bodies.star.dimensions[0].axes.y.mappings = [{ module: 'world.III', parameter: 'x', min: 0, equilibrium: 0.5, max: 1 }];
    });
    expect(rack.bodies.star!.dimensions[0].axes.y.mappings).toHaveLength(1);
    expect(validateRack(rack, { resolveKind }).ok).toBe(true);
  });

  it('keeps only the Star\'s own racks, the mixer and body axes as targets', () => {
    const rack = edit((raw) => {
      const star = raw.bodies.star;
      raw.mixer.params.width = 2;
      star.dimensions[0].axes.x.mappings.push(
        { module: 'mixer', parameter: 'send', min: 0, equilibrium: 0, max: 1 },
        { module: 'moon.II', parameter: 'x', min: 0, equilibrium: 0.5, max: 1 },
        { module: 'w3', parameter: 'cutoff', min: 0, equilibrium: 0.5, max: 1 },
      );
    });
    expect(rack.mixer.params).toEqual({ worldLevel: 0 });
    expect(rack.bodies.star!.dimensions[0].axes.x.mappings).toHaveLength(1);
  });

  it('keeps the Main mix on the Orbiter, with or without a Star', () => {
    const noStar = edit((raw) => {
      raw.bodies.star = null as never;
      raw.mixer.params.moonLevel = -6;
    });
    expect(noStar.bodies.star).toBeNull();
    expect(noStar.mixer.params).toEqual({ moonLevel: -6, worldLevel: 0 });
    // A draft saved while the mix lived in the Star gives its values once; the Orbiter's own win.
    const legacy = edit((raw) => {
      raw.mixer = { params: { worldLevel: -3 } };
      Object.assign(raw.bodies.star, { mixer: { params: { worldLevel: -9, moonLevel: -12 } } });
    });
    expect(legacy.mixer.params).toEqual({ moonLevel: -12, worldLevel: -3 });
    expect(legacy.bodies.star).not.toHaveProperty('mixer');
  });

  it('drops Star mappings to the Moon when the Orbiter has no Moon', () => {
    const rack = edit((raw) => {
      raw.bodies.moon = null;
      raw.bodies.star.dimensions[0].axes.y.mappings = [{ module: 'moon.I', parameter: 'x', min: 0, equilibrium: 0.5, max: 1 }];
    });
    expect(rack.bodies.moon).toBeNull();
    expect(rack.bodies.star!.dimensions[0].axes.y.mappings).toEqual([]);
  });
});

describe('validateRack', () => {
  it('passes the reference record', () => {
    expect(validateRack(normalizeRack(makeRack()), { resolveKind })).toEqual({ ok: true, errors: [] });
  });

  it('enforces sound rack length: at least one module, at most three audio effects', () => {
    const empty = edit((raw) => {
      raw.bodies.world.dimensions[1].sound.rack = [];
    });
    expect(codes(validateRack(empty))).toContain(RACK_ERRORS.RACK_TOO_SHORT);
    // A Moon may be empty, as the Star may: it returns nothing until it holds an effect.
    const emptyMoon = edit((raw) => {
      raw.bodies.moon!.dimensions.forEach((d) => { d.sound.rack = []; });
    });
    expect(codes(validateRack(emptyMoon))).not.toContain(RACK_ERRORS.RACK_TOO_SHORT);
    // Switched off, a dimension is out of the path and may stay empty.
    const off = edit((raw) => {
      raw.bodies.world.dimensions[2].sound.rack = [];
      raw.bodies.world.dimensions[2].enabled = false;
    });
    expect(codes(validateRack(off))).not.toContain(RACK_ERRORS.RACK_TOO_SHORT);

    const long = edit((raw) => {
      raw.bodies.world.dimensions[2].sound.rack.push(
        { moduleId: 'ps.filter', moduleVersion: '1.0.0' },
        { moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' },
        { moduleId: 'ps.filter', moduleVersion: '1.0.0' },
      );
    });
    // Four effects in dimension III, which receives sound: effects only, so the shape alone says so.
    expect(codes(validateRack(long))).toContain(RACK_ERRORS.RACK_TOO_LONG);
    expect(codes(validateRack(long, { resolveKind })).filter((code) => code === RACK_ERRORS.RACK_TOO_LONG)).toHaveLength(1);

    // [MIDI effect] → instrument → three effects is a full head, not a long one.
    const full = edit((raw) => {
      raw.bodies.world.dimensions[0].sound.rack.push(
        { moduleId: 'ps.bitcrusher', moduleVersion: '1.0.0' },
        { moduleId: 'ps.filter', moduleVersion: '1.0.0' },
      );
    });
    expect(codes(validateRack(full, { resolveKind }))).not.toContain(RACK_ERRORS.RACK_TOO_LONG);

    // A Moon rack receives sound: four effects are too long even with no resolver.
    const moon = edit((raw) => {
      const rack = raw.bodies.moon!.dimensions[0].sound.rack;
      while (rack.length < 4) rack.push({ moduleId: 'ps.filter', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(moon))).toContain(RACK_ERRORS.RACK_TOO_LONG);

    // Six effects in a head rack: said once, not by the shape and again by the kinds.
    const six = edit((raw) => {
      const rack = raw.bodies.world.dimensions[0].sound.rack;
      rack.length = 0;
      for (let i = 0; i < 6; i += 1) rack.push({ moduleId: 'ps.filter', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(six, { resolveKind })).filter((code) => code === RACK_ERRORS.RACK_TOO_LONG)).toHaveLength(1);
  });

  it('keeps enabled dimensions a prefix: I always on, only the last switches off', () => {
    const middleOff = edit((raw) => {
      raw.bodies.world.dimensions[1].enabled = false;
    });
    expect(codes(validateRack(middleOff))).toEqual([RACK_ERRORS.ENABLED_NOT_PREFIX]);

    const firstOff = edit((raw) => {
      raw.bodies.star.dimensions[0].enabled = false;
    });
    expect(codes(validateRack(firstOff))).toEqual([RACK_ERRORS.ENABLED_NOT_PREFIX]);

    const lastOff = edit((raw) => {
      raw.bodies.world.dimensions[2].enabled = false;
    });
    expect(validateRack(lastOff, { resolveKind }).ok).toBe(true);
  });

  it('holds sound rack type order [MIDI] → instrument → effects', () => {
    const effectFirst = edit((raw) => {
      raw.bodies.world.dimensions[0].sound.rack.reverse();
    });
    expect(codes(validateRack(effectFirst, { resolveKind }))).toContain(RACK_ERRORS.RACK_ORDER);
  });

  describe('World I makes the Orbiter Audio or Notes', () => {
    const PLAYS: Record<string, 'notes' | 'track'> = { 'ps.synth': 'notes', 'ps.mono': 'notes', 'ps.trackPlayer': 'track', 'ps.granular': 'track' };
    const resolvePlays = (id: string) => PLAYS[id];
    const kinds = (id: string, version: string | null) => (id === 'ps.mono' ? 'instrument' : resolveKind(id, version));
    /** `moduleId` in II, beside World I's instrument (the fixture's Audio player, or `first`). */
    const second = (moduleId: string, first?: string) => edit((raw) => {
      if (first) raw.bodies.world.dimensions[0].sound.rack[1].moduleId = first;
      raw.bodies.world.dimensions[1].sound.rack = [{ slotId: 'w4', moduleId, moduleVersion: '1.0.0', params: {} }];
    });
    const check = (rack: ReturnType<typeof second>) => codes(validateRack(rack, { resolveKind: kinds, resolvePlays }));

    it('refuses a track instrument outside dimension I', () => {
      expect(check(second('ps.trackPlayer'))).toEqual([RACK_ERRORS.TRACK_OUTSIDE_FIRST]);
      expect(check(second('ps.granular', 'ps.synth'))).toEqual([RACK_ERRORS.TRACK_OUTSIDE_FIRST]);
    });

    it('takes a notes instrument there in a Notes Orbiter, with or without polyphony', () => {
      expect(check(second('ps.synth', 'ps.synth'))).toEqual([]);
      expect(check(second('ps.mono', 'ps.synth'))).toEqual([]);
    });

    it('refuses one there in an Audio Orbiter: II and III hold effects', () => {
      expect(check(second('ps.synth'))).toEqual([RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT]);
    });
  });

  describe('the note chain: [generator] → MIDI effects → a notes instrument', () => {
    const slot = (moduleId: string, params: Record<string, number> = {}) => ({ moduleId, moduleVersion: '1.0.0', params });
    /** World I's rack replaced by `modules`, the audio effect after them kept. */
    const head = (...modules: ReturnType<typeof slot>[]) => edit((raw) => {
      raw.bodies.world.dimensions[0].sound.rack = [...modules, slot('ps.filter')];
    });
    const check = (rack: ReturnType<typeof head>) => codes(validateRack(rack, { resolveKind, resolveNotes }));

    it('takes a generator first, then MIDI effects in any order, before a notes instrument', () => {
      expect(check(head(slot('ps.steps'), slot('ps.transpose'), slot('ps.arp'), slot('ps.synth')))).toEqual([]);
      expect(check(head(slot('ps.arp'), slot('ps.transpose'), slot('ps.synth')))).toEqual([]);
      expect(check(head(slot('ps.transpose'), slot('ps.steps'), slot('ps.synth')))).toContain(RACK_ERRORS.RACK_ORDER);
      expect(check(head(slot('ps.steps'), slot('ps.steps'), slot('ps.synth')))).toContain(RACK_ERRORS.RACK_ORDER);
    });

    it('holds eleven MIDI effects, not twelve, and says so once', () => {
      const eleven = Array.from({ length: 11 }, () => slot('ps.transpose'));
      expect(check(head(...eleven, slot('ps.synth')))).toEqual([]);
      const twelve = check(head(...eleven, slot('ps.transpose'), slot('ps.synth')));
      expect(twelve.filter((code) => code === RACK_ERRORS.MIDI_TOO_MANY)).toHaveLength(1);
      expect(twelve).not.toContain(RACK_ERRORS.RACK_TOO_LONG);
    });

    it('puts nothing before an instrument that plays no notes', () => {
      expect(check(head(slot('ps.transpose'), slot('ps.trackPlayer')))).toEqual([RACK_ERRORS.MIDI_NEEDS_NOTES]);
      expect(check(head(slot('ps.trackPlayer')))).toEqual([]);
    });

    it('refuses a chain whose notes expand past sixteen note voices, and says why', () => {
      // Polyphony 8 × a 3-note chord = 24.
      const over = validateRack(head(slot('ps.chords'), slot('ps.synth')), { resolveKind, resolveNotes });
      expect(codes(over)).toEqual([RACK_ERRORS.LANE_BUDGET]);
      expect(over.errors[0].message).toMatch(/8 notes expand to 24 note voices/);
      // 4 held notes × a 4-note chord = 16: exactly the budget.
      expect(check(head(slot('ps.chords', { size: 4 }), slot('ps.synth', { polyphony: 4 })))).toEqual([]);
      // Two chord effects multiply.
      expect(check(head(slot('ps.chords', { size: 2 }), slot('ps.chords', { size: 2 }), slot('ps.synth', { polyphony: 5 }))))
        .toEqual([RACK_ERRORS.LANE_BUDGET]);
    });

    it('skips the note rules without a resolver: the fixture\'s arp before an audio player stays legal', () => {
      expect(validateRack(normalizeRack(makeRack()), { resolveKind }).ok).toBe(true);
      expect(codes(validateRack(normalizeRack(makeRack()), { resolveKind, resolveNotes }))).toEqual([RACK_ERRORS.MIDI_NEEDS_NOTES]);
    });
  });

  it('puts instruments only in head racks, exactly one each', () => {
    const noInstrument = edit((raw) => {
      raw.bodies.world.dimensions[0].sound.rack.splice(0, 2);
    });
    expect(codes(validateRack(noInstrument, { resolveKind }))).toContain(RACK_ERRORS.INSTRUMENT_REQUIRED);

    const downstreamInstrument = edit((raw) => {
      raw.bodies.world.dimensions[2].sound.rack.unshift({ moduleId: 'ps.granular', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(downstreamInstrument, { resolveKind }))).toContain(RACK_ERRORS.INSTRUMENT_NOT_ALLOWED);

    const moonInstrument = edit((raw) => {
      raw.bodies.moon!.dimensions[0].sound.rack.unshift({ moduleId: 'ps.granular', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(moonInstrument, { resolveKind }))).toContain(RACK_ERRORS.INSTRUMENT_NOT_ALLOWED);

    const moonMidi = edit((raw) => {
      raw.bodies.moon!.dimensions[0].sound.rack.unshift({ moduleId: 'ps.arp', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(moonMidi, { resolveKind }))).toContain(RACK_ERRORS.MIDI_NOT_ALLOWED);
  });

  it('lets the Star run no main effects, but never an instrument', () => {
    const bare = edit((raw) => {
      raw.bodies.star.dimensions[0].sound.rack = [];
      raw.bodies.star.dimensions[0].axes.z.mappings = [];
    });
    expect(validateRack(bare, { resolveKind })).toEqual({ ok: true, errors: [] });

    const withInstrument = edit((raw) => {
      raw.bodies.star.dimensions[0].sound.rack.unshift({ moduleId: 'ps.granular', moduleVersion: '1.0.0' });
    });
    expect(codes(validateRack(withInstrument, { resolveKind }))).toContain(RACK_ERRORS.INSTRUMENT_NOT_ALLOWED);
  });

  it('keeps a switched-off Moon or Star dimension effects-only', () => {
    const rack = edit((raw) => {
      for (const body of ['moon', 'star'] as const) {
        raw.bodies[body]!.dimensions.push({
          enabled: false,
          sound: { rack: [{ slotId: `${body}-bad`, moduleId: 'ps.granular', moduleVersion: '1.0.0' }] },
        } as RawDimension);
      }
    });
    const errors = validateRack(rack, { resolveKind }).errors;
    expect(errors.filter((error) => error.code === RACK_ERRORS.INSTRUMENT_NOT_ALLOWED).map((error) => error.path)).toEqual([
      'bodies.moon.dimensions[1].sound.rack[0]',
      'bodies.star.dimensions[1].sound.rack[0]',
    ]);
  });

  it('lets a layered head dimension be switched off without breaking the rack', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions.pop();
      raw.bodies.world.dimensions[1].enabled = false;
    });
    expect(validateRack(rack, { resolveKind })).toEqual({ ok: true, errors: [] });
  });

  it('reports routing that does not hold exactly the enabled dimensions (hand-built records)', () => {
    const rack = normalizeRack(makeRack())!;
    rack.bodies.world.routing.stages = [['I', 'II']];
    expect(codes(validateRack(rack, { resolveKind }))).toContain(RACK_ERRORS.ROUTING_MISMATCH);
  });

  it('keeps World dimension I in the first stage', () => {
    const rack = edit((raw) => {
      raw.bodies.world.routing.stages = [['II'], ['I'], ['III']];
    });
    expect(codes(validateRack(rack, { resolveKind }))).toContain(RACK_ERRORS.ROUTING_HEAD);
  });

  it('reports unknown modules when a kind resolver is given, and skips kind rules without one', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[2].sound.rack[0].moduleId = 'ps.mystery';
    });
    expect(codes(validateRack(rack, { resolveKind }))).toContain(RACK_ERRORS.MODULE_UNKNOWN);
    expect(validateRack(rack).ok).toBe(true);
  });

  it('lets both ends of a mapping sit on the same side of its resting point', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].axes.z.mappings = [{ module: 'w3', parameter: 'drive', min: 12, equilibrium: 0, max: 36 }];
    });
    expect(codes(validateRack(rack))).toEqual([]);
  });

  it('rejects one parameter claimed by two axes', () => {
    const world = edit((raw) => {
      raw.bodies.world.dimensions[0].axes.z.mappings = [{ module: 'w3', parameter: 'cutoff', min: 0, equilibrium: 1, max: 2 }];
    });
    const result = validateRack(world);
    expect(codes(result)).toEqual([RACK_ERRORS.AXIS_DOUBLE_CLAIM]);
    expect(result.errors[0].path).toBe('bodies.world.dimensions[0].axes.z.mappings[0]');

    // Star targets are body-wide: two Star dimensions cannot both drive the Moon level.
    const star = edit((raw) => {
      raw.bodies.star.dimensions.push({
        axes: { x: { mappings: [{ module: 'mixer', parameter: 'moonLevel', min: 0, equilibrium: 0.5, max: 1 }] } },
      } as unknown as RawDimension);
    });
    expect(codes(validateRack(star))).toEqual([RACK_ERRORS.AXIS_DOUBLE_CLAIM]);
  });
});

describe('axis names, monitor modes and toggles', () => {
  it('keeps an axis name trimmed and cut to length, and drops a blank one', () => {
    const rack = edit((raw) => {
      const { axes } = raw.bodies.world.dimensions[0];
      axes.x.name = '  Cuts  ';
      axes.y = { ...axes.y, name: '   ' };
      axes.z = { ...axes.z, name: 'A name far longer than any label can show' };
    });
    const { axes } = rack.bodies.world.dimensions[0];
    expect(axes.x.name).toBe('Cuts');
    expect('name' in axes.y).toBe(false);
    expect(axes.z.name).toHaveLength(24);
  });

  it('never stores a mapping\'s monitor mode: the device\'s Panel says how play shows it', () => {
    const rack = edit((raw) => {
      const [first] = raw.bodies.world.dimensions[0].axes.x.mappings as Array<Record<string, unknown>>;
      first.monitor = 'screen';
    });
    expect('monitor' in rack.bodies.world.dimensions[0].axes.x.mappings[0]).toBe(false);
  });

  it('keeps up to four lines of toggles (one when none is given), with only switches of its own racks', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{
        x: { name: ' Mods ', mappings: [{ module: 'w3', parameter: 'lfoEnabled' }, { module: 'nowhere', parameter: 'bypass' }] },
        y: { mappings: [{ module: 'w3', parameter: 'bypass', inverse: true }] },
      }, { x: { on: true } }, {}, {}, { x: { on: true } }];
    });
    const [line, second, ...more] = rack.bodies.world.dimensions[0].toggles;
    expect(second.x).toEqual({ mappings: [] });
    expect(more).toHaveLength(2);
    expect(normalizeRack({ schemaVersion: RACK_SCHEMA_VERSION })!.bodies.world.dimensions[0].toggles).toHaveLength(1);
    expect(line.x).toEqual({ name: 'Mods', mappings: [{ module: 'w3', parameter: 'lfoEnabled' }] });
    expect(line.y).toEqual({ mappings: [{ module: 'w3', parameter: 'bypass', inverse: true }] });
    expect(line.z).toEqual({ mappings: [] });
    expect(normalizeRack(rack)).toEqual(rack);
  });

  it('rejects one switch flipped by two toggles, and answers who owns a switch', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{
        x: { mappings: [{ module: 'w3', parameter: 'lfoEnabled' }] },
        z: { mappings: [{ module: 'w3', parameter: 'lfoEnabled', inverse: true }] },
      }];
    });
    const result = validateRack(rack);
    expect(codes(result)).toEqual([RACK_ERRORS.TOGGLE_DOUBLE_CLAIM]);
    expect(result.errors[0].path).toBe('bodies.world.dimensions[0].toggles[0].z.mappings[0]');
    expect(findToggleClaim(rack, 'world', 'w3', 'lfoEnabled')).toMatchObject({ dimensionId: 'I', line: 0, axis: 'x', index: 0 });
    expect(findToggleClaim(rack, 'world', 'w3', 'bypass')).toBeNull();
  });
});

describe('the transport as a toggle target', () => {
  it('is kept on any body\'s toggles for its four switches, and nowhere else', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{
        x: { mappings: [{ module: 'transport', parameter: 'loop' }, { module: 'transport', parameter: 'tempo' }] },
        y: { mappings: [{ module: 'transport', parameter: 'play', inverse: true }] },
      }];
      raw.bodies.world.dimensions[0].axes = { x: { mappings: [{ module: 'transport', parameter: 'loop', min: 0, equilibrium: 0.5, max: 1 }] } } as never;
    });
    const dimension = rack.bodies.world.dimensions[0];
    expect(dimension.toggles[0].x.mappings).toEqual([{ module: 'transport', parameter: 'loop' }]);
    expect(dimension.toggles[0].y.mappings).toEqual([{ module: 'transport', parameter: 'play', inverse: true }]);
    // No range to drive: an axis cannot name it.
    expect(dimension.axes.x.mappings).toEqual([]);
    expect(normalizeRack(rack)).toEqual(rack);
  });

  it('reaches the Moon and the Star too', () => {
    const rack = edit((raw) => {
      raw.bodies.star.dimensions[0].toggles = [{ z: { mappings: [{ module: 'transport', parameter: 'stop' }] } }];
    });
    expect(rack.bodies.star!.dimensions[0].toggles[0].z.mappings).toEqual([{ module: 'transport', parameter: 'stop' }]);
  });

  it('is flipped by one toggle in the whole record, not one per body', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{ x: { mappings: [{ module: 'transport', parameter: 'loop' }] } }];
      raw.bodies.star.dimensions[0].toggles = [{ x: { mappings: [{ module: 'transport', parameter: 'loop' }] } }];
    });
    const result = validateRack(rack);
    expect(codes(result)).toEqual([RACK_ERRORS.TRANSPORT_DOUBLE_CLAIM]);
    expect(result.errors[0].path).toBe('bodies.star.dimensions[0].toggles[0].x.mappings[0]');
    // Another switch of it is another claim.
    const other = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{ x: { mappings: [{ module: 'transport', parameter: 'loop' }] } }];
      raw.bodies.star.dimensions[0].toggles = [{ x: { mappings: [{ module: 'transport', parameter: 'stop' }] } }];
    });
    expect(validateRack(other).ok).toBe(true);
  });

  it('does not repeat a same-body double claim as a transport one', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].toggles = [{
        x: { mappings: [{ module: 'transport', parameter: 'loop' }] },
        y: { mappings: [{ module: 'transport', parameter: 'loop' }] },
      }];
    });
    expect(codes(validateRack(rack))).toEqual([RACK_ERRORS.TOGGLE_DOUBLE_CLAIM]);
  });

  it('is a reserved id: no slot may take it', () => {
    expect(isReservedTarget('transport')).toBe(true);
  });
});

describe('findAxisClaim', () => {
  it('answers who owns a parameter, for the mapping precheck', () => {
    const rack = normalizeRack(makeRack())!;
    expect(findAxisClaim(rack, 'world', 'w3', 'cutoff')).toMatchObject({ dimensionId: 'I', axis: 'x', index: 0 });
    expect(findAxisClaim(rack, 'world', 'w3', 'drive')).toBeNull();
    expect(findAxisClaim(rack, 'star', 'world.I', 'x')).toMatchObject({ axis: 'y' });
    expect(findAxisClaim(rack, 'moon', 'w3', 'cutoff')).toBeNull();
  });
});

describe('the look', () => {
  it('keeps a theme and the colours and fonts that are its own; the Ring is no part of it', () => {
    const rack = edit((raw) => {
      raw.look = {
        panel: { theme: ' th-004::light ', colors: { primary: '#ff0000', accentC: '', tertiary: '#000' }, fonts: { body: 'inter', title: 7 } },
        ring: { on: false, color: '#00ff00', amplitude: 40 },
      };
    });
    expect(rack.look).toEqual({
      panel: { theme: 'th-004::light', colors: { primary: '#ff0000' }, fonts: { body: 'inter' } },
    });
    expect(normalizeRack(rack)).toEqual(rack);
  });

  it('reads a highlight saved under its old name, accentC, as the highlight', () => {
    const rack = edit((raw) => {
      raw.look = { panel: { theme: null, colors: { accentC: '#00ffaa' }, fonts: {} } };
    });
    expect(rack.look.panel.colors).toEqual({ highlight: '#00ffaa' });
  });

  it('is the default look when a record carries none, and a dimension carries its own only when untied', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[1].visual = { look: { panel: { colors: { secondary: '#123456' } } }, panels: [] };
      raw.bodies.world.dimensions[2].visual = { look: { ring: { on: false, tilt: 90 } }, panels: [] };
    });
    expect(rack.bodies.world.dimensions[2].visual).not.toHaveProperty('look');
    expect(rack.look).toEqual(defaultLook());
    expect(rack.bodies.world.dimensions[0].visual).toEqual({ rack: [], panels: freshPanels(rack.bodies.world.dimensions[0]) });
    expect(rack.bodies.world.dimensions[1].visual.look).toEqual({
      panel: { theme: null, colors: { secondary: '#123456' }, fonts: {} },
    });
  });

  it('drops an own look that holds no part', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[1].visual = { look: { glow: 1 }, panels: [] };
    });
    expect(rack.bodies.world.dimensions[1].visual).toEqual({ rack: [], panels: freshPanels(rack.bodies.world.dimensions[1]) });
  });
});

describe("each device's Panel", () => {
  it('keeps one per sound slot in their own order: a stranger and a second one go, a slot without one gets one after the slot before it', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].visual = {
        panels: [
          { slotId: 'w3', on: false, show: 'nonsense' },
          { slotId: 'gone', on: false, show: 'screen' },
          { slotId: 'w1', show: 'mapping' },
          { slotId: 'w3', on: true, show: 'mapping' },
          { on: true },
        ],
      };
    });
    const world = rack.bodies.world.dimensions[0];
    const channel = world.sound.rack.at(-1)!.slotId;
    expect(world.visual.panels).toEqual([
      { slotId: 'w3', on: false, show: 'screen' },
      // Neither the Channel nor w2 had one: each comes in after the Panel of the slot before it in the rack.
      { slotId: channel, on: true, show: 'screen' },
      { slotId: 'w1', on: true, show: 'mapping' },
      { slotId: 'w2', on: true, show: 'screen' },
    ]);
  });

  it('keeps six on at most: past them, the later ones go off, and a slot without one gets it off', () => {
    const rack = edit((raw) => {
      const dimension = raw.bodies.world.dimensions[0];
      dimension.sound.rack = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ slotId: `e${n}`, moduleId: 'ps.filter', moduleVersion: '1.0.0', params: {} }));
      dimension.visual = { panels: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ slotId: `e${n}`, on: true, show: 'screen' })) };
    });
    const { panels } = rack.bodies.world.dimensions[0].visual;
    expect(panels.filter((panel) => panel.on).map((panel) => panel.slotId)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(panels.slice(6).map((panel) => [panel.slotId, panel.on])).toEqual([['e7', false], ['e8', false], [rack.bodies.world.dimensions[0].sound.rack.at(-1)!.slotId, false]]);
  });
});

describe("a dimension's visual rack", () => {
  const V1 = 'world.I.visual.1';
  // A visual module of the rack's own (any but the embedded one: the Grain disk lives by its link, below).
  const disk = { slotId: V1, moduleId: 'ps.loFi', moduleVersion: '1.0.0', on: true, params: { amount: 0.4 } };
  const withVisual = (slot: Record<string, unknown> = disk) => edit((raw) => {
    raw.bodies.world.dimensions[0].visual = { rack: [slot], panels: [] };
    raw.bodies.world.dimensions[0].axes.z.mappings.push({ module: V1, parameter: 'amount', min: 0, equilibrium: 0.4, max: 1 });
  });
  const resolveDomain = (moduleId: string) => (moduleId === 'ps.grainDisk' || moduleId === 'ps.loFi' ? 'visual' as const : 'sound' as const);

  it('holds a visual module under its own slot id, so an axis drives it like a sound module', () => {
    const rack = withVisual();
    expect(rack.bodies.world.dimensions[0].visual.rack).toEqual([disk]);
    expect(rack.bodies.world.dimensions[0].axes.z.mappings.map((m) => m.module)).toEqual([V1]);
    expect(validateRack(rack, { resolveKind, resolveDomain }).ok).toBe(true);
  });

  it('stores what a slot reacts to sparsely: no input, React 0 and not stopped are absent', () => {
    const stored = (slot: Record<string, unknown>) => withVisual({ ...disk, ...slot }).bodies.world.dimensions[0].visual.rack[0];
    expect(stored({ input: 'star', react: 250, stopped: true })).toEqual({ ...disk, input: 'star', react: 100, stopped: true });
    expect(stored({ input: 'sun', react: 0, stopped: false, on: false })).toEqual({ ...disk, on: false });
  });

  it('keeps what a slot remembers of a sound slot only while its dimension holds that slot', () => {
    const stored = (slot: Record<string, unknown>) => withVisual({ ...disk, ...slot }).bodies.world.dimensions[0].visual.rack[0];
    expect(stored({ suggestedBy: 'w3' })).toEqual({ ...disk, suggestedBy: 'w3' });
    // w4 is another dimension's.
    expect(stored({ suggestedBy: 'w4' })).toEqual(disk);
  });

  it('keeps a link on the embedded module alone, one per sound slot, and no embedded module without its slot', () => {
    const grains = { ...disk, moduleId: 'ps.grainDisk' };
    const stored = (...slots: Record<string, unknown>[]) => edit((raw) => {
      raw.bodies.world.dimensions[0].visual = { rack: slots, panels: [] };
    }).bodies.world.dimensions[0].visual.rack;
    expect(stored({ ...grains, link: 'w3' })).toEqual([{ ...grains, link: 'w3' }]);
    // No link, a link to a slot that is nowhere, a second one on the same slot: none of them is kept.
    expect(stored(grains)).toEqual([]);
    expect(stored({ ...grains, link: 'gone' })).toEqual([]);
    expect(stored({ ...grains, link: 'w3' }, { ...grains, slotId: 'world.I.visual.2', link: 'w3' }).map((slot) => slot.slotId)).toEqual([V1]);
    // Any other module has no link, and stays.
    expect(stored({ ...disk, link: 'w3' })).toEqual([disk]);
    // An embedded module takes none of the rack's three places.
    const four = edit((raw) => {
      raw.bodies.world.dimensions[0].visual = { rack: [{ ...grains, link: 'w3' }, ...[2, 3, 4].map((n) => ({ ...disk, slotId: `world.I.visual.${n}` }))], panels: [] };
    });
    expect(codes(validateRack(four, { resolveDomain }))).toEqual([]);
  });

  it('mints a visual slot id across both racks, and never lets a sound slot read as a visual one', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].visual = { rack: [{ moduleId: 'ps.loFi' }, { slotId: 'mine', moduleId: 'ps.loFi' }, disk], panels: [] };
      raw.bodies.world.dimensions[1].sound.rack[0].slotId = 'world.II.visual.1';
    });
    // The explicit id is kept by its slot; the minted ones skip it.
    expect(rack.bodies.world.dimensions[0].visual.rack.map((slot) => slot.slotId)).toEqual(['world.I.visual.2', 'world.I.visual.3', V1]);
    expect(rack.bodies.world.dimensions[1].sound.rack[0].slotId).not.toBe('world.II.visual.1');
  });

  it("keeps a dimension's Auto visuals only when switched off", () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].visual = { panels: [], auto: false };
      raw.bodies.world.dimensions[1].visual = { panels: [], auto: true };
    });
    expect(rack.bodies.world.dimensions[0].visual).toEqual({ rack: [], panels: freshPanels(rack.bodies.world.dimensions[0]), auto: false });
    expect(rack.bodies.world.dimensions[1].visual).toEqual({ rack: [], panels: freshPanels(rack.bodies.world.dimensions[1]) });
  });

  it('drops a mapping onto a visual slot the dimension does not hold', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].axes.z.mappings.push({ module: V1, parameter: 'amount', min: 0, equilibrium: 0, max: 1 });
    });
    expect(rack.bodies.world.dimensions[0].axes.z.mappings).toEqual([]);
  });

  it('holds visual modules only, three at most', () => {
    const rack = withVisual();
    const wrong = validateRack(rack, { resolveDomain: () => 'sound' });
    expect(codes(wrong)).toEqual([RACK_ERRORS.MODULE_WRONG_DOMAIN]);
    expect(wrong.errors[0].path).toBe('bodies.world.dimensions[0].visual.rack[0]');
    const full = edit((raw) => {
      raw.bodies.world.dimensions[0].visual = { rack: [1, 2, 3, 4].map(() => ({ moduleId: 'ps.loFi', moduleVersion: '1.0.0' })), panels: [] };
    });
    expect(codes(validateRack(full, { resolveDomain }))).toEqual([RACK_ERRORS.VISUAL_RACK_TOO_LONG]);
  });
});

describe('the piano roll clips', () => {
  const withClips = (clips: unknown) => edit((raw) => {
    (raw.bodies.world.dimensions[0] as unknown as { sound: Record<string, unknown> }).sound.clips = clips;
  });
  const clipsOf = (rack: ReturnType<typeof normalizeRack>) => rack!.bodies.world.dimensions[0].sound.clips;
  const one = (clip: unknown) => withClips({ v: 1, clips: [clip], playing: 0 });

  it('are absent while the set is the default one (one empty clip, playing), so old Orbiters store nothing new', () => {
    expect(clipsOf(normalizeRack(makeRack()))).toBeUndefined();
    expect(clipsOf(one({ notes: [], loopStart: 0, loopLength: 16 }))).toBeUndefined();
    // The old single clip is replaced, not read.
    const old = edit((raw) => {
      (raw.bodies.world.dimensions[0] as unknown as { sound: Record<string, unknown> }).sound.clip = { notes: [{ pitch: 60, start: 0, length: 1 }] };
    });
    expect('clip' in old.bodies.world.dimensions[0].sound).toBe(false);
    expect(clipsOf(old)).toBeUndefined();
  });

  it('keep usable notes, clamp their values, drop the rest, and sort them', () => {
    const clip = clipsOf(one({
      loopStart: 0,
      loopLength: 8,
      notes: [
        { id: 'b', pitch: 64, start: 2, length: 1, velocity: 300, chance: 50 },
        { id: 'a', pitch: 200.4, start: 0, length: 0.5, velocity: 90, release: 64, muted: true },
        { id: 'x', pitch: 60, start: 1, length: 0 },
        { id: 'y', pitch: Number.NaN, start: 1, length: 1 },
        { id: 'a', pitch: 62, start: 1, length: 1 },
      ],
    }))!.clips[0]!;
    expect(clip.loopLength).toBe(8);
    expect(clip.notes).toEqual([
      { id: 'a', pitch: 127, start: 0, length: 0.5, velocity: 90, muted: true },
      { id: 'n2', pitch: 62, start: 1, length: 1, velocity: 100 },
      { id: 'b', pitch: 64, start: 2, length: 1, velocity: 127, chance: 50 },
    ]);
  });

  it('keep an empty clip in its place with its name and start marker; a name is cut to 12 characters', () => {
    const clips = clipsOf(withClips({
      v: 1,
      clips: [{ notes: [], loopStart: 0, loopLength: 16 }, null, { notes: [], loopStart: 4, loopLength: 8, name: 'A very long verse name', start: 6 }, null],
      playing: 2,
    }))!;
    expect(clips.clips).toEqual([
      { notes: [], loopStart: 0, loopLength: 16 },
      null,
      { notes: [], loopStart: 4, loopLength: 8, name: 'A very long ', start: 6 },
    ]);
    expect(clips.playing).toBe(2);
  });

  it('play only a place holding a clip, and keep a launch waiting only with its beat', () => {
    const empty = clipsOf(withClips({ v: 1, clips: [{ notes: [{ pitch: 60, start: 0, length: 1 }] }, null, { notes: [] }], playing: 1, next: 1, at: 8 }))!;
    expect(empty.playing).toBeNull();
    expect('next' in empty).toBe(false);
    const waiting = clipsOf(withClips({ v: 1, clips: [{ notes: [] }, { notes: [] }], playing: 0, next: 1, at: 8 }))!;
    expect([waiting.next, waiting.at]).toEqual([1, 8]);
    const stop = clipsOf(withClips({ v: 1, clips: [{ notes: [] }], playing: 0, next: null, at: 4 }))!;
    expect([stop.next, stop.at]).toEqual([null, 4]);
    const noBeat = clipsOf(withClips({ v: 1, clips: [{ notes: [] }, { notes: [] }], playing: 0, next: 1 }))!;
    expect('next' in noBeat).toBe(false);
  });

  it('round-trip, drop a waiting launch at save, stay on the sound rack only, and refuse more notes than a clip or a set holds', () => {
    const rack = withClips({ v: 1, clips: [{ loopStart: 4, loopLength: 4, notes: [{ id: 'a', pitch: 60, start: 0, length: 1, velocity: 100 }] }, { notes: [], loopStart: 0, loopLength: 16 }], playing: 1 });
    expect(normalizeRack(rack)).toEqual(rack);
    const waiting = withClips({ v: 1, clips: [{ notes: [] }, { notes: [] }], playing: 0, next: 1, at: 8, launched: { at: 4, start: 0 } });
    const saved = clipsOf(restingRack(waiting))!;
    expect(['next' in saved, 'at' in saved, 'launched' in saved]).toEqual([false, false, false]);
    expect(clipsOf(waiting)!.next).toBe(1);
    const visual = edit((raw) => {
      (raw.bodies.world.dimensions[0] as unknown as { visual: Record<string, unknown> }).visual.clips = { v: 1, clips: [{ notes: [{ pitch: 60, start: 0, length: 1 }] }], playing: 0 };
    });
    expect('clips' in visual.bodies.world.dimensions[0].visual).toBe(false);
    const notes = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, pitch: 60, start: i / 4, length: 0.25 }));
    const big = one({ notes: notes(4097) });
    expect(codes(validateRack(big))).toContain(RACK_ERRORS.CLIP_TOO_LONG);
    const full = withClips({ v: 1, clips: Array.from({ length: 5 }, () => ({ notes: notes(4000) })), playing: 0 });
    expect(codes(validateRack(full))).toEqual([RACK_ERRORS.CLIP_SET_TOO_BIG]);
  });
});

describe("the World's Ring", () => {
  it('is no fixed target any more: `ring` reads as a slot id nothing holds', () => {
    const rack = edit((raw) => {
      raw.bodies.world.dimensions[0].axes.x.mappings.push({ module: 'ring', parameter: 'amplitude', min: 0, equilibrium: 1, max: 4 });
    });
    expect(rack.bodies.world.dimensions[0].axes.x.mappings.some((m) => m.module === 'ring')).toBe(false);
  });
});
