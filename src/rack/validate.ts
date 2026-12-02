// Rack description — legality. Pure; see constants.ts.
//
// validateRack() takes a NORMALIZED record (normalizeRack output) and lists every rule it breaks.
// The edit surface filters moves to legal ones up front; this is the gate at release (and the
// backend's release compile), and the source of the error codes the UI and tests speak. Save and
// load never gate on it: a draft may be illegal mid-edit. A few checks (dimension count, routing
// membership) can only fail for records built by hand without the normalizer; they stay so the
// release gate holds for any input.
//
// Rack legality needs each module's kind and domain, which the module manifests own. Pass
// `resolveKind(moduleId, moduleVersion) => 'midi' | 'instrument' | 'effect' | undefined` and
// `resolveDomain(moduleId, moduleVersion) => 'sound' | 'visual' | undefined`; without them the kind
// and domain rules are skipped (structure, routing and axis rules still run). The kind rules are the
// sound rack's (a signal path); a visual rack holds visual modules, three at most.
//
// The lane budget needs what each module does with notes: pass `resolveNotes(moduleId, moduleVersion,
// params)`. A `notes` instrument answers its polyphony, a generator or MIDI effect how many lanes it
// puts out per lane in; anything else (a `track` instrument, an effect) answers undefined. Without it
// the note rules are skipped.

import { clipSetNotes } from './clipSet';
import {
  RACK_SCHEMA_VERSION,
  DIMENSION_IDS,
  MIN_SOUND_RACK_LENGTH,
  MIN_MOON_SOUND_RACK_LENGTH,
  MIN_STAR_SOUND_RACK_LENGTH,
  MAX_RACK_LENGTH,
  MAX_VISUAL_RACK_LENGTH,
  MAX_SOUND_RACK_SLOTS,
  MAX_MIDI_EFFECTS,
  MAX_NOTE_LANES,
  MODULE_KINDS,
  MAX_CLIP_NOTES,
  MAX_CLIP_SET_NOTES,
  CLIP_PLACES,
  TRANSPORT_TARGET,
  type DimensionId,
  type Domain,
  isBodyAxes,
  isChannel,
} from './constants';
import { findCrossClaims, findDoubleClaims, findDoubleToggleClaims, findDoubleTransportClaims } from './claims';
import { MAX_DRUM_HITS } from './drumPattern';
import { drumPatternOf } from './slotPattern';
import type { RackBody, RackIssue, RackRecord, RackSlot } from './types';
import type { SlotNotes } from 'entangled-worlds-orbiters-shared/faust';

/** A module's kind for a stored id and version, or undefined when it doesn't resolve. */
export type ResolveKind = (moduleId: string, moduleVersion: string | null) => string | undefined;
/** A module's domain for a stored id and version, or undefined when it doesn't resolve. */
export type ResolveDomain = (moduleId: string, moduleVersion: string | null) => Domain | undefined;
/**
 * What a module does with notes, at its stored values: a `notes` instrument's polyphony (how many
 * notes enter its chain), or a generator's or MIDI effect's lanes out per lane in (1 unless it adds
 * notes). Undefined for everything else. The one shape for this: the registry answers it, the
 * validator, the Studio and the composer (`VoiceSlot.notes`) read it.
 */
/**
 * What a slot does with notes: a notes instrument's polyphony (and its program constants, an Analog
 * Synth's unison `U`, when it has any), or a generator's or MIDI effect's lanes out per lane in.
 */
export type { SlotNotes };
export type ResolveNotes = (moduleId: string, moduleVersion: string | null, params: RackSlot['params']) => SlotNotes | undefined;
/** What an instrument plays (its manifest's `plays`), or undefined when it doesn't resolve. */
export type ResolvePlays = (moduleId: string, moduleVersion: string | null) => 'notes' | 'track' | undefined;
export interface ValidateRackOptions {
  resolveKind?: ResolveKind;
  resolveDomain?: ResolveDomain;
  resolveNotes?: ResolveNotes;
  resolvePlays?: ResolvePlays;
}
type Report = (code: string, path: string, message: string) => void;

/** A standalone signal chain uses the World's kind/order and lane rules, without a rack's routing. */
export function validateModuleChain(slots: RackSlot[], options: ValidateRackOptions): { ok: boolean; errors: RackIssue[] } {
  const errors: RackIssue[] = [];
  const report: Report = (code, path, message) => errors.push({ code, path, message });
  if (!options.resolveKind || !options.resolveNotes) throw new Error('chain validation needs the module registry');
  const hasNotes = slots.some((slot) => ['generator', 'midi', 'instrument'].includes(options.resolveKind!(slot.moduleId, slot.moduleVersion) ?? ''));
  validateSoundKinds(slots, 'modules', hasNotes, false, options.resolveKind, report);
  validateNoteChain(slots, 'modules', options.resolveKind, options.resolveNotes, report);
  return { ok: errors.length === 0, errors };
}

export const RACK_ERRORS = Object.freeze({
  SCHEMA_VERSION: 'SCHEMA_VERSION',
  DIMENSIONS_COUNT: 'DIMENSIONS_COUNT',
  ENABLED_NOT_PREFIX: 'ENABLED_NOT_PREFIX',
  RACK_TOO_SHORT: 'RACK_TOO_SHORT',
  RACK_TOO_LONG: 'RACK_TOO_LONG',
  MODULE_UNKNOWN: 'MODULE_UNKNOWN',
  MODULE_WRONG_DOMAIN: 'MODULE_WRONG_DOMAIN',
  VISUAL_RACK_TOO_LONG: 'VISUAL_RACK_TOO_LONG',
  RACK_ORDER: 'RACK_ORDER',
  INSTRUMENT_REQUIRED: 'INSTRUMENT_REQUIRED',
  INSTRUMENT_NOT_ALLOWED: 'INSTRUMENT_NOT_ALLOWED',
  MIDI_NOT_ALLOWED: 'MIDI_NOT_ALLOWED',
  MIDI_TOO_MANY: 'MIDI_TOO_MANY',
  MIDI_NEEDS_NOTES: 'MIDI_NEEDS_NOTES',
  LANE_BUDGET: 'LANE_BUDGET',
  TRACK_OUTSIDE_FIRST: 'TRACK_OUTSIDE_FIRST',
  AUDIO_ORBITER_INSTRUMENT: 'AUDIO_ORBITER_INSTRUMENT',
  ROUTING_HEAD: 'ROUTING_HEAD',
  ROUTING_MISMATCH: 'ROUTING_MISMATCH',
  AXIS_DOUBLE_CLAIM: 'AXIS_DOUBLE_CLAIM',
  TOGGLE_DOUBLE_CLAIM: 'TOGGLE_DOUBLE_CLAIM',
  TRANSPORT_DOUBLE_CLAIM: 'TRANSPORT_DOUBLE_CLAIM',
  CROSS_CLAIM: 'CROSS_CLAIM',
  CLIP_TOO_LONG: 'CLIP_TOO_LONG',
  CLIP_SET_TOO_BIG: 'CLIP_SET_TOO_BIG',
  DRUM_PATTERN_TOO_BIG: 'DRUM_PATTERN_TOO_BIG',
  CHANNEL_PLACE: 'CHANNEL_PLACE',
  BODY_AXES_PLACE: 'BODY_AXES_PLACE',
});

/** `rack` is a normalized rack (normalizeRack output). */
export function validateRack(
  rack: RackRecord | null | undefined,
  options: ValidateRackOptions = {},
): { ok: boolean; errors: RackIssue[] } {
  const errors: RackIssue[] = [];
  const report: Report = (code, path, message) => errors.push({ code, path, message });

  if (!rack || rack.schemaVersion !== RACK_SCHEMA_VERSION) {
    report(RACK_ERRORS.SCHEMA_VERSION, 'schemaVersion', `expected schemaVersion ${RACK_SCHEMA_VERSION}`);
    return { ok: false, errors };
  }

  // One shape, three bodies. Only the World generates sound (its first stage holds the instruments);
  // the Moon's input is the send and the Star's is the world+moon mix, so both are effects-only.
  // The Star may run no main effects at all, and a Moon may return nothing, so their sound racks may
  // be empty.
  const { world, moon, star } = rack.bodies;
  validateBody(world, 'bodies.world', { headStageHoldsInstrument: true, channel: true, minSound: MIN_SOUND_RACK_LENGTH }, options, report);
  if (moon) {
    validateBody(moon, 'bodies.moon', { headStageHoldsInstrument: false, channel: true, minSound: MIN_MOON_SOUND_RACK_LENGTH }, options, report);
  }
  if (star) {
    validateBody(star, 'bodies.star', { headStageHoldsInstrument: false, channel: false, minSound: MIN_STAR_SOUND_RACK_LENGTH }, options, report);
  }

  // The voice has one transport: a button of it belongs to one toggle in the whole record, not per body.
  for (const claim of findDoubleTransportClaims({ world, moon, star })) {
    const dimensionIndex = DIMENSION_IDS.indexOf(claim.dimensionId);
    report(
      RACK_ERRORS.TRANSPORT_DOUBLE_CLAIM,
      `bodies.${claim.body}.dimensions[${dimensionIndex}].toggles[${claim.line}].${claim.axis}.mappings[${claim.index}]`,
      `${TRANSPORT_TARGET}.${claim.parameter} is already flipped by ${claim.ownedBy.body}.${claim.ownedBy.dimensionId}.t${claim.ownedBy.axis}`,
    );
  }

  return { ok: errors.length === 0, errors };
}

function validateDimensions(dimensions: RackBody['dimensions'], path: string, report: Report): void {
  if (dimensions.length < 1 || dimensions.length > DIMENSION_IDS.length) {
    report(RACK_ERRORS.DIMENSIONS_COUNT, `${path}.dimensions`, 'a body carries 1–3 dimensions');
  }
  // At least one enabled, and only the last can be switched off → enabled is a non-empty prefix.
  let seenDisabled = false;
  dimensions.forEach((dimension, index) => {
    if (!dimension.enabled) {
      seenDisabled = true;
      if (index === 0) {
        report(RACK_ERRORS.ENABLED_NOT_PREFIX, `${path}.dimensions[0].enabled`, 'dimension I is always enabled');
      }
    } else if (seenDisabled) {
      report(
        RACK_ERRORS.ENABLED_NOT_PREFIX,
        `${path}.dimensions[${index}].enabled`,
        'dimensions switch off from the last one only',
      );
    }
  });
}

function validateBody(
  body: RackBody,
  path: string,
  { headStageHoldsInstrument, channel, minSound }: { headStageHoldsInstrument: boolean; channel: boolean; minSound: number },
  options: ValidateRackOptions,
  report: Report,
): void {
  validateDimensions(body.dimensions, path, report);

  const stages = body.routing.stages;
  const headStage = new Set<DimensionId>(headStageHoldsInstrument ? stages[0] || [] : []);

  // Routing must hold exactly the enabled dimensions (the normalizer guarantees it; keep the check
  // for hand-built records). In the World, dimension I carries the generator and is always first.
  const enabled = body.dimensions.filter((dimension) => dimension.enabled).map((dimension) => dimension.id);
  const routed = stages.flat();
  if (routed.length !== enabled.length || !enabled.every((id) => routed.includes(id))) {
    report(RACK_ERRORS.ROUTING_MISMATCH, `${path}.routing.stages`, 'stages must hold every enabled dimension exactly once');
  }
  if (headStageHoldsInstrument && !headStage.has(DIMENSION_IDS[0])) {
    report(RACK_ERRORS.ROUTING_HEAD, `${path}.routing.stages[0]`, 'dimension I carries the instrument and is always in the first stage');
  }
  // The Star's dimension I shows the Main mix, which is ahead of every Star dimension: it runs first, alone.
  if (!channel && enabled.includes(DIMENSION_IDS[0]) && !(stages[0]?.length === 1 && stages[0][0] === DIMENSION_IDS[0])) {
    report(RACK_ERRORS.ROUTING_HEAD, `${path}.routing.stages[0]`, "the Star's dimension I runs first and alone");
  }

  body.dimensions.forEach((dimension, index) => {
    // Enabled dimensions are head racks iff they sit in the World's first stage. A disabled World
    // dimension is not routed, so it has no position yet: only its rack order is judged (null);
    // where it lands when switched back on is the edit surface's move to make legal. Moon and Star
    // sound racks are never head racks, enabled or not.
    let isHead: boolean | null = false;
    if (headStageHoldsInstrument) {
      isHead = dimension.enabled ? headStage.has(dimension.id) : null;
    }
    const rackPath = `${path}.dimensions[${index}].sound.rack`;
    // A World or Moon rack ends with its one Channel (the normalizer keeps it there); a Star rack
    // holds none. It is the rack's shape: it counts toward no length below.
    const utilities = dimension.sound.rack.filter(isChannel).length;
    if (channel ? utilities !== 1 || !isChannel(dimension.sound.rack[dimension.sound.rack.length - 1]) : utilities > 0) {
      report(RACK_ERRORS.CHANNEL_PLACE, rackPath, channel ? 'a World or Moon rack ends with its one Channel' : 'a Star rack holds no Channel');
    }
    // Body axes: a Star dimension's, one at most. It makes no sound and counts toward no length.
    const axes = dimension.sound.rack.filter(isBodyAxes).length;
    if (channel ? axes > 0 : axes > 1 || (axes === 1 && !isBodyAxes(dimension.sound.rack[0]))) {
      report(RACK_ERRORS.BODY_AXES_PLACE, rackPath, channel ? 'only a Star rack holds Body axes' : 'a Star rack holds one Body axes at most, at its head');
    }
    const rack = dimension.sound.rack.filter((slot) => !isChannel(slot) && !isBodyAxes(slot));
    // A disabled dimension is out of the path: nothing to hold yet.
    const min = dimension.enabled ? minSound : 0;
    if (rack.length < min) {
      report(RACK_ERRORS.RACK_TOO_SHORT, rackPath, `a sound rack holds at least ${min} module`);
    }
    // A sound rack's effects are counted with their kinds (below); here only what the rack can't
    // hold whatever its kinds: a rack that receives sound holds effects only.
    const max = isHead !== false ? MAX_SOUND_RACK_SLOTS : MAX_RACK_LENGTH;
    const tooLong = rack.length > max;
    if (tooLong) {
      report(RACK_ERRORS.RACK_TOO_LONG, rackPath, `a sound rack holds at most ${max} modules`);
    }
    if (typeof options.resolveDomain === 'function') {
      rack.forEach((slot, slotIndex) => expectDomain(slot, 'sound', `${rackPath}[${slotIndex}]`, options.resolveDomain!, report));
    }
    validateVisualRack(dimension, `${path}.dimensions[${index}].visual.rack`, options, report);
    const clips = dimension.sound.clips;
    if (clips) {
      const clipsPath = `${path}.dimensions[${index}].sound.clips`;
      if (clips.clips.length > CLIP_PLACES) report(RACK_ERRORS.CLIP_SET_TOO_BIG, `${clipsPath}.clips`, `a clip set holds at most ${CLIP_PLACES} clips`);
      clips.clips.forEach((clip, place) => {
        if (clip && clip.notes.length > MAX_CLIP_NOTES) {
          report(RACK_ERRORS.CLIP_TOO_LONG, `${clipsPath}.clips[${place}].notes`, `a clip holds at most ${MAX_CLIP_NOTES} notes`);
        }
      });
      if (clipSetNotes(clips) > MAX_CLIP_SET_NOTES) {
        report(RACK_ERRORS.CLIP_SET_TOO_BIG, clipsPath, `a dimension's clips hold at most ${MAX_CLIP_SET_NOTES} notes together`);
      }
    }
    dimension.sound.rack.forEach((slot, slotIndex) => {
      const hits = drumPatternOf(slot.pattern)?.beats.reduce((sum, beat) => sum + beat.hits.length, 0) ?? 0;
      if (hits > MAX_DRUM_HITS) {
        report(RACK_ERRORS.DRUM_PATTERN_TOO_BIG, `${path}.dimensions[${index}].sound.rack[${slotIndex}].pattern`, `a drum pattern holds at most ${MAX_DRUM_HITS} hits`);
      }
    });
    if (typeof options.resolveKind === 'function') {
      const soundPath = `${path}.dimensions[${index}].sound.rack`;
      validateSoundKinds(dimension.sound.rack, soundPath, isHead, tooLong, options.resolveKind, report);
      if (typeof options.resolveNotes === 'function') {
        validateNoteChain(dimension.sound.rack, soundPath, options.resolveKind, options.resolveNotes, report);
      }
      // World I's instrument makes the Orbiter Audio or Notes. Only I plays the track; II and III
      // hold a notes instrument only in a Notes Orbiter (an Audio Orbiter's hold effects).
      const { resolveKind, resolvePlays } = options;
      if (headStageHoldsInstrument && dimension.id !== DIMENSION_IDS[0] && typeof resolvePlays === 'function') {
        const plays = (slot: RackSlot) => (resolveKind(slot.moduleId, slot.moduleVersion) === 'instrument' ? resolvePlays(slot.moduleId, slot.moduleVersion) : undefined);
        const audioOrbiter = body.dimensions.find((d) => d.id === DIMENSION_IDS[0])?.sound.rack.some((slot) => plays(slot) === 'track') ?? false;
        dimension.sound.rack.forEach((slot, slotIndex) => {
          if (resolveKind(slot.moduleId, slot.moduleVersion) !== 'instrument') return;
          if (plays(slot) !== 'notes') {
            report(RACK_ERRORS.TRACK_OUTSIDE_FIRST, `${soundPath}[${slotIndex}]`, 'only dimension I plays the track: II and III hold notes instruments');
          } else if (audioOrbiter) {
            report(RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT, `${soundPath}[${slotIndex}]`, 'dimension I plays the track, so II and III hold effects only');
          }
        });
      }
    }
  });

  validateAxes(body, path, report);
}

/** A module where `domain` is expected belongs to it (a module that doesn't resolve is the kind rules' to report). */
function expectDomain(module: Pick<RackSlot, 'moduleId' | 'moduleVersion'>, domain: Domain, path: string, resolveDomain: ResolveDomain, report: Report): void {
  const moduleDomain = resolveDomain(module.moduleId, module.moduleVersion);
  if (moduleDomain && moduleDomain !== domain) {
    report(RACK_ERRORS.MODULE_WRONG_DOMAIN, path, `${module.moduleId} is a ${moduleDomain} module, not ${domain}`);
  }
}

/**
 * A visual rack holds visual modules, `MAX_VISUAL_RACK_LENGTH` of its own at most: one embedded in a
 * sound slot (linked to it) is that slot's, and takes no place.
 */
function validateVisualRack(dimension: RackBody['dimensions'][number], path: string, options: ValidateRackOptions, report: Report): void {
  const { rack } = dimension.visual;
  if (rack.filter((slot) => slot.link === undefined).length > MAX_VISUAL_RACK_LENGTH) {
    report(RACK_ERRORS.VISUAL_RACK_TOO_LONG, path, `a visual rack holds at most ${MAX_VISUAL_RACK_LENGTH} modules`);
  }
  if (typeof options.resolveDomain !== 'function') return;
  rack.forEach((slot, index) => expectDomain(slot, 'visual', `${path}[${index}]`, options.resolveDomain!, report));
}

/**
 * `isHead`: a head rack (true), a rack that receives signal (false), or not routed yet (null).
 * `tooLong`: its length was already reported, so too many effects isn't reported again.
 */
function validateSoundKinds(rack: RackSlot[], path: string, isHead: boolean | null, tooLong: boolean, resolveKind: ResolveKind, report: Report): void {
  let previousRank = -1;
  let instruments = 0;
  let midiEffects = 0;
  let effects = 0;
  rack.forEach((slot, index) => {
    // The Channel is the rack's own: an effect, whatever resolves.
    const kind = isChannel(slot) ? 'effect' : resolveKind(slot.moduleId, slot.moduleVersion);
    const rank = (MODULE_KINDS as readonly (string | undefined)[]).indexOf(kind);
    const slotPath = `${path}[${index}]`;
    if (rank === -1) {
      report(RACK_ERRORS.MODULE_UNKNOWN, slotPath, `unknown module ${slot.moduleId}@${slot.moduleVersion}`);
      return;
    }
    // [generator?] → midi* → instrument → effect*: a strictly serial rack in fixed type order. MIDI
    // effects and effects repeat; a generator and the instrument at most once each (the instrument is
    // counted below).
    if (rank < previousRank || (rank === previousRank && kind === 'generator')) {
      report(RACK_ERRORS.RACK_ORDER, slotPath, 'sound rack order is [generator] → MIDI effects → instrument → audio effects');
    }
    previousRank = Math.max(previousRank, rank);
    if (kind === 'instrument') instruments += 1;
    if (kind === 'effect' && !isChannel(slot) && !isBodyAxes(slot)) effects += 1;
    if (kind === 'midi') {
      midiEffects += 1;
      if (midiEffects === MAX_MIDI_EFFECTS + 1) {
        report(RACK_ERRORS.MIDI_TOO_MANY, slotPath, `a head rack holds at most ${MAX_MIDI_EFFECTS} MIDI effects`);
      }
    }
    if ((kind === 'midi' || kind === 'generator') && isHead === false) {
      report(RACK_ERRORS.MIDI_NOT_ALLOWED, slotPath, 'a generator or MIDI effect only sits before an instrument, in a head rack');
    }
    if (kind === 'instrument' && isHead === false) {
      report(RACK_ERRORS.INSTRUMENT_NOT_ALLOWED, slotPath, 'a rack that already receives signal is effects-only');
    }
  });
  if (effects > MAX_RACK_LENGTH && !tooLong) {
    report(RACK_ERRORS.RACK_TOO_LONG, path, `a sound rack holds at most ${MAX_RACK_LENGTH} audio effects`);
  }
  if (instruments > 1 || (isHead === true && instruments === 0)) {
    report(
      instruments === 0 ? RACK_ERRORS.INSTRUMENT_REQUIRED : RACK_ERRORS.RACK_ORDER,
      path,
      instruments === 0 ? 'a head rack holds exactly one instrument' : 'a rack holds at most one instrument',
    );
  }
}

/**
 * The notes in front of an instrument (MODULE_DESIGN_STANDARD.md, "Notes"): a generator or MIDI effect
 * feeds only a `notes` instrument, and the lanes reaching it (its polyphony, multiplied by every
 * module that adds notes) stay within MAX_NOTE_LANES. Order and placement are validateSoundKinds'.
 */
function validateNoteChain(rack: RackSlot[], path: string, resolveKind: ResolveKind, resolveNotes: ResolveNotes, report: Report): void {
  const instrumentIndex = rack.findIndex((slot) => resolveKind(slot.moduleId, slot.moduleVersion) === 'instrument');
  if (instrumentIndex < 0) return;
  const chain = rack.slice(0, instrumentIndex).filter((slot) => {
    const kind = resolveKind(slot.moduleId, slot.moduleVersion);
    return kind === 'generator' || kind === 'midi';
  });
  const instrument = rack[instrumentIndex];
  const notes = resolveNotes(instrument.moduleId, instrument.moduleVersion, instrument.params);
  const polyphony = notes && 'polyphony' in notes ? notes.polyphony : null;
  if (polyphony === null) {
    if (chain.length > 0) {
      report(RACK_ERRORS.MIDI_NEEDS_NOTES, `${path}[${instrumentIndex}]`, `${instrument.moduleId} plays no notes, so nothing can sit before it`);
    }
    return;
  }
  const lanes = chain.reduce((count, slot) => {
    const own = resolveNotes(slot.moduleId, slot.moduleVersion, slot.params);
    return count * (own && 'lanesPerLane' in own ? own.lanesPerLane : 1);
  }, polyphony);
  // An instrument whose note voices run copies of themselves (unison) spends the budget per copy.
  const copies = notes && 'copies' in notes ? notes.copies ?? 1 : 1;
  if (lanes * copies > MAX_NOTE_LANES) {
    report(
      RACK_ERRORS.LANE_BUDGET,
      `${path}[${instrumentIndex}]`,
      copies > 1
        ? `${polyphony} notes expand to ${lanes} note voices of ${copies} copies each; an instrument plays at most ${MAX_NOTE_LANES}`
        : `${polyphony} notes expand to ${lanes} note voices; an instrument plays at most ${MAX_NOTE_LANES}`,
    );
  }
}

// A mapping's min, equilibrium and max are free: a range can run either way, and both ends can
// sit on the same side of the resting point (at rest a drive is off; either way the axis turns, it adds).
function validateAxes(body: RackBody, path: string, report: Report): void {
  for (const duplicate of findDoubleClaims(body)) {
    const dimensionIndex = DIMENSION_IDS.indexOf(duplicate.dimensionId);
    report(
      RACK_ERRORS.AXIS_DOUBLE_CLAIM,
      `${path}.dimensions[${dimensionIndex}].axes.${duplicate.axis}.mappings[${duplicate.index}]`,
      `${duplicate.module}.${duplicate.parameter} is already driven by ${duplicate.ownedBy.dimensionId}.${duplicate.ownedBy.axis}`,
    );
  }
  // A switch belongs to one toggle at most, as a parameter to one axis.
  for (const duplicate of findDoubleToggleClaims(body)) {
    const dimensionIndex = DIMENSION_IDS.indexOf(duplicate.dimensionId);
    report(
      RACK_ERRORS.TOGGLE_DOUBLE_CLAIM,
      `${path}.dimensions[${dimensionIndex}].toggles[${duplicate.line}].${duplicate.axis}.mappings[${duplicate.index}]`,
      `${duplicate.module}.${duplicate.parameter} is already flipped by ${duplicate.ownedBy.dimensionId}.t${duplicate.ownedBy.axis}`,
    );
  }
  // And one driver of either kind: a parameter an axis drives is not also a toggle's.
  for (const crossed of findCrossClaims(body)) {
    const dimensionIndex = DIMENSION_IDS.indexOf(crossed.dimensionId);
    report(
      RACK_ERRORS.CROSS_CLAIM,
      `${path}.dimensions[${dimensionIndex}].toggles[${crossed.line}].${crossed.axis}.mappings[${crossed.index}]`,
      `${crossed.module}.${crossed.parameter} is already driven by ${crossed.ownedBy.dimensionId}.${crossed.ownedBy.axis}`,
    );
  }
}
