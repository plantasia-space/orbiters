/**
 * @file src/ui/react/studio/rack/rackKinds.ts
 * @description The sound rack's kind order as the Studio edits it: [generator] → MIDI effects →
 * instrument → up to three audio effects. The World's first-stage dimensions generate, so each holds
 * one instrument; every other rack is effects-only (MODULE_DESIGN_STANDARD.md §3, §4.3). World I's
 * instrument makes the Orbiter Audio (a track instrument) or Notes: an Audio Orbiter plays its track in
 * I alone, so II and III hold effects; a Notes Orbiter may add a notes instrument to II and III, and
 * one outside the first stage moves into it. A generator or
 * MIDI effect only goes before a `notes` instrument, and the lanes its notes expand to stay within the
 * instrument's note voices (the lane budget). The capabilities and the drawer ask these, so an edit is
 * refused the same way wherever it comes from. The release gate (validateRack) stays the last word.
 */
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { offeredOn } from '../../../../audio/modules/schema';
import { MAX_MIDI_EFFECTS, MAX_NOTE_LANES, MAX_RACK_LENGTH, isBodyAxes, isChannel, type ModuleKind } from '../../../../rack/constants';
import { bodyOf, rackOf, type BodyKey, type DimensionId, type Rack, type RackSlot } from './stageRack';
import { budgetLanes, fitVoices, fittedLaneShares, laneContexts, laneShares, noteLanes } from '../../../../audio/modules/laneBudget';

// The lane budget lives with the modules (the module embed reads it too); the Studio's callers keep importing it here.
export { fitVoices, fittedLaneShares, laneContexts, laneShares, noteLanes };

/**
 * The rack a Studio edit leaves, lane-fitted (MIDI standard §2): past the budget, the instrument's
 * Voices lowered to the most that fits, in the same edit. Unchanged when it fits, or nothing can.
 */
export const fitted = <S extends Slot & { slotId?: string }>(slots: readonly S[]): S[] => fitVoices(slots)?.slots ?? [...slots];

/** What the kind rules read of a slot: its module, and its values where the lane budget needs them. */
type Slot = Pick<RackSlot, 'moduleId'> & Partial<Pick<RackSlot, 'moduleVersion' | 'params'>>;

const RANK: Readonly<Record<ModuleKind, number>> = { generator: 0, midi: 1, instrument: 2, effect: 3 };

export const kindOf = (moduleId: string): ModuleKind | undefined => MODULE_CATALOG.get(moduleId)?.kind;
/** The module is not offered on `body` (its manifest's `bodies`): nothing adds it there or puts it in a slot there. */
const notOnBody = (moduleId: string, body: BodyKey) => !offeredOn(MODULE_CATALOG.get(moduleId)?.manifest, body);
/** An instrument that plays the Orbiter's track (not notes): only World dimension I holds one. */
export const playsTrack = (moduleId: string): boolean =>
  kindOf(moduleId) === 'instrument' && MODULE_CATALOG.get(moduleId)?.manifest.plays !== 'notes';

/** The World's instruments, whichever dimension holds them. */
const worldInstruments = (rack: Rack | null | undefined) => (['I', 'II', 'III'] as const)
  .flatMap((dimension) => rackOf(rack, 'world', dimension).filter((slot) => kindOf(slot.moduleId) === 'instrument'));

/** The rack holds a module that plays the track: the Orbiter has an audio to choose. */
export const rackPlaysTrack = (rack: Rack | null | undefined): boolean =>
  worldInstruments(rack).some((slot) => playsTrack(slot.moduleId));

/**
 * The World holds an instrument: what it plays is what the Orbiter is (Audio or Notes). World I's says
 * it; with World I emptied, II's and III's still do (the Orbiter stays Notes while it is rebuilt).
 */
export const worldPlays = (rack: Rack | null | undefined): boolean => worldInstruments(rack).length > 0;

/** A World instrument plays notes: a Notes Orbiter, the only one whose II and III hold instruments. */
export const worldPlaysNotes = (rack: Rack | null | undefined): boolean =>
  worldInstruments(rack).some((slot) => !playsTrack(slot.moduleId));

/**
 * Why an instrument can't sit in World II or III, or null: the track is World I's alone, and a notes
 * instrument goes there only in a Notes Orbiter (an Audio Orbiter's II and III hold effects).
 */
function instrumentPlaceProblem(rack: Rack | null | undefined, dimension: DimensionId, moduleId: string) {
  if (dimension === 'I') return null;
  if (playsTrack(moduleId)) return 'trackInFirstOnly' as const;
  return worldPlaysNotes(rack) ? null : 'notesOrbiterOnly' as const;
}

/**
 * A module this build doesn't know sits with the effects, where it was. A World or Moon rack's Channel
 * comes after every effect: nothing is added or moved past it.
 */
const rankOf = (slot: Slot) => (isChannel(slot) ? RANK.effect + 1 : RANK[kindOf(slot.moduleId) ?? 'effect']);

/** Three audio effects at most; the note chain, the instrument in front, the Channel and Body axes don't count. */
export const isRackFull = (slots: readonly Slot[]) =>
  slots.filter((slot) => kindOf(slot.moduleId) === 'effect' && !isChannel(slot) && !isBodyAxes(slot)).length >= MAX_RACK_LENGTH;

/**
 * Why the slot can't be removed, moved, replaced or bypassed, or null: a World or Moon dimension's Channel
 * is the rack's shape (`fixedModule`).
 */
export function fixedProblem(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, slotId: string) {
  return isChannel(rackOf(rack, body, dimension).find((slot) => slot.slotId === slotId)) ? 'fixedModule' as const : null;
}

/**
 * What's wrong with the rack's note chain after an edit, or null: a generator or MIDI effect left
 * with no `notes` instrument after it (`needsNotes`: the instrument was removed, or replaced by one
 * that plays a track), or notes past the lane budget (`laneBudget`).
 */
export function noteChainProblem(slots: readonly Slot[]): 'needsNotes' | 'laneBudget' | null {
  // What the head spends, unison copies included: the count the validator refuses past the budget.
  const lanes = budgetLanes(slots);
  if (lanes === null) return slots.some((slot) => rankOf(slot) < RANK.instrument) ? 'needsNotes' : null;
  return lanes > MAX_NOTE_LANES ? 'laneBudget' : null;
}

/** A World dimension that's switched on: it may hold an instrument. */
function isEnabledWorldDimension(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId): boolean {
  return body === 'world' && !!bodyOf(rack, 'world')?.dimensions.find((d) => d.id === dimension)?.enabled;
}

/** Where a module of `kind` may be inserted into `slots`, keeping the kind order: [first, last]. */
export function placeRange(slots: readonly Slot[], kind: ModuleKind): [number, number] {
  const rank = RANK[kind];
  return [slots.filter((slot) => rankOf(slot) < rank).length, slots.filter((slot) => rankOf(slot) <= rank).length];
}

/**
 * Where `moduleId` may sit in `slots`: its kind's place, with Body axes always at the head and nothing
 * moved or added in front of it. The add and the move capabilities ask this, so the assistant can't break it.
 */
export function slotRange(slots: readonly Slot[], moduleId: string): [number, number] {
  if (isBodyAxes({ moduleId })) return [0, 0];
  const [first, last] = placeRange(slots, kindOf(moduleId) ?? 'effect');
  const head = isBodyAxes(slots[0]) ? 1 : 0;
  return [Math.max(first, head), Math.max(last, head)];
}

/** Why `moduleId` can't be added to this rack, or null. */
export function addProblem(
  rack: Rack | null | undefined,
  body: BodyKey,
  dimension: DimensionId,
  slots: readonly Slot[],
  moduleId: string,
): 'unknownModule' | 'fixedModule' | 'kindNotAllowed' | 'wrongBody' | 'axesThere' | 'trackInFirstOnly' | 'notesOrbiterOnly' | 'dropsBand' | 'rackFull' | 'instrumentFirst' | 'instrumentThere' | 'generatorThere' | 'midiFull' | 'needsNotes' | 'laneBudget' | null {
  const kind = kindOf(moduleId);
  if (!kind) return 'unknownModule';
  if (notOnBody(moduleId, body)) return 'wrongBody';
  // The rack gives each World dimension its own: never one more, anywhere.
  if (isChannel({ moduleId })) return 'fixedModule';
  // Body axes: a Star dimension's, one at most (its knobs are the bodies' axes: a second shows the same).
  if (isBodyAxes({ moduleId })) return body !== 'star' ? 'kindNotAllowed' : slots.some(isBodyAxes) ? 'axesThere' : null;
  if (kind === 'effect') {
    if (isRackFull(slots)) return 'rackFull';
    // A World dimension in the first stage makes the sound: with no instrument yet, an effect there
    // has nothing to work on, so the instrument comes first. (A later stage receives sound: effects fit.)
    const head = body === 'world' && !!bodyOf(rack, 'world')?.routing.stages[0]?.includes(dimension);
    return head && !slots.some((slot) => kindOf(slot.moduleId) === 'instrument') ? 'instrumentFirst' : null;
  }
  // An instrument, a generator or a MIDI effect only in an enabled World dimension (the head racks).
  if (!isEnabledWorldDimension(rack, body, dimension)) return 'kindNotAllowed';
  // An instrument outside the first stage moves into it with the instrument (the rack edit re-wires
  // the World in the same step).
  if (kind === 'instrument') {
    const place = instrumentPlaceProblem(rack, dimension, moduleId);
    if (place) return place;
    if (slots.some((slot) => kindOf(slot.moduleId) === 'instrument')) return 'instrumentThere';
    // A track instrument into an empty World I makes the Orbiter Audio: II's and III's instruments go
    // with it (`dropNotes`), as they do when one takes the place of World I's notes instrument.
    return dimension === 'I' && playsTrack(moduleId) && notesBand(rack).length ? 'dropsBand' : null;
  }
  // A generator or MIDI effect: before an instrument that plays notes, one generator, eleven MIDI
  // effects, and the notes they expand to within the instrument's note voices.
  if (noteLanes(slots) === null) return 'needsNotes';
  if (kind === 'generator' && slots.some((slot) => kindOf(slot.moduleId) === 'generator')) return 'generatorThere';
  if (kind === 'midi' && slots.filter((slot) => kindOf(slot.moduleId) === 'midi').length >= MAX_MIDI_EFFECTS) return 'midiFull';
  const definition = MODULE_CATALOG.get(moduleId)!;
  // Past the budget, the add lowers the instrument's Voices to fit (lane fitting): refused only when
  // not even one voice would.
  return noteChainProblem(fitted([...slots, { moduleId, moduleVersion: definition.version, params: {} }]));
}

/**
 * Why `moduleId` can't be added to a dimension's sound rack as it stands, or null: the one question
 * the add capability and the Studio's picker both ask, of the same rack.
 */
export function addProblemAt(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, moduleId: string) {
  if (!bodyOf(rack, body)?.dimensions.some((d) => d.id === dimension)) return 'noDimension' as const;
  return addProblem(rack, body, dimension, rackOf(rack, body, dimension), moduleId);
}

/** A place the drawer offers to add a module: the chain indices [from, at] it stands for. */
export type InsertPoint = { from: number; at: number };

/**
 * Where the drawer offers to add a module. With an instrument: in front of it (the note chain, all of
 * [0, its index]: a generator goes first, a MIDI effect last), and after the last module (effects).
 * Without one: the head (the instrument's place), and after the last module when effects
 * already sit there. A rack with nothing in it has one, at 0.
 */
export function insertPoints(slots: readonly Slot[]): InsertPoint[] {
  const instrument = slots.findIndex((slot) => kindOf(slot.moduleId) === 'instrument');
  const head = { from: 0, at: Math.max(instrument, 0) };
  const end = effectsEnd(slots);
  return end === head.at ? [head] : [head, { from: end, at: end }];
}

/** Where the effects end: the rack's end, or before a World or Moon rack's Channel. */
const effectsEnd = (slots: readonly Slot[]) => slots.length - (isChannel(slots[slots.length - 1]) ? 1 : 0);

/**
 * Whether a module the rack takes (addProblemAt said null) fits at `point`, or `notHere`: its kind's
 * place meets the point, and effects only after the last module. `rack.addModule` given the point's
 * `at` puts it there (it keeps every module within its kind's place).
 */
export function placeProblem(slots: readonly Slot[], moduleId: string, point: InsertPoint): 'notHere' | null {
  const kind = kindOf(moduleId);
  if (!kind) return 'notHere';
  // Body axes makes no sound: it goes at the head, where the dimension's axes start.
  if (isBodyAxes({ moduleId })) return point.from === 0 ? null : 'notHere';
  // Effects are added after the last module (dragged elsewhere after), so a Moon shows one place.
  if (kind === 'effect' && point.at !== effectsEnd(slots)) return 'notHere';
  const [first, last] = placeRange(slots, kind);
  return last < point.from || first > point.at ? 'notHere' : null;
}

/** Why `moduleId` can't be added at `point` of a dimension's sound rack, or null: addProblemAt, then placeProblem. */
export function addProblemAtPoint(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, moduleId: string, point: InsertPoint) {
  return addProblemAt(rack, body, dimension, moduleId) ?? placeProblem(rackOf(rack, body, dimension), moduleId, point);
}

/** The note chain: the generators and MIDI effects in front of the instrument. */
export const noteChainOf = <S extends Slot>(slots: readonly S[]): S[] => slots.filter((slot) => rankOf(slot) < RANK.instrument);

/**
 * The rack after an edit, without a note chain the edit left with no notes instrument to play into
 * (the instrument removed, or replaced by one that plays a track): what `dropNotes` does.
 */
export const withoutStrandedNotes = <S extends Slot>(slots: readonly S[]): S[] =>
  (noteChainProblem(slots) === 'needsNotes' ? slots.filter((slot) => rankOf(slot) >= RANK.instrument) : [...slots]);

/**
 * Why the module in `slotId` can't be replaced by `moduleId`, or null: the replace capability and the
 * drawer's Replace menu ask this of the same rack. `needsNotes`: the new instrument plays no notes, so
 * the note chain in front of it would have nothing to play into (it can go with it: `dropNotes`).
 * `dropsBand`: a track instrument in World I makes the Orbiter Audio, so II's and III's instruments and
 * note chains go too (`dropNotes`).
 */
export function replaceProblem(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, slotId: string, moduleId: string) {
  const slots = rackOf(rack, body, dimension);
  const current = slots.find((slot) => slot.slotId === slotId);
  if (!current) return 'noSlot' as const;
  if (isChannel(current) || isChannel({ moduleId })) return 'fixedModule' as const;
  // Body axes is no effect's stand-in, nor one its.
  if (isBodyAxes(current) !== isBodyAxes({ moduleId })) return 'kindNotAllowed' as const;
  const kind = kindOf(moduleId);
  if (!kind) return 'unknownModule' as const;
  if (kind !== kindOf(current.moduleId)) return 'kindNotAllowed' as const;
  if (notOnBody(moduleId, body)) return 'wrongBody' as const;
  if (body === 'world' && kind === 'instrument') {
    const place = instrumentPlaceProblem(rack, dimension, moduleId);
    if (place) return place;
    // World I turning Audio: the instruments of II and III (and their note chains) would have nothing
    // to play beside, so they go with the swap (`dropsBand`), as a note chain does (`dropNotes`).
    if (dimension === 'I' && playsTrack(moduleId) && notesBand(rack).length) return 'dropsBand' as const;
  }
  // Another instrument's polyphony, or another MIDI effect's lanes, past the budget is refused: lane
  // fitting is for an added note module or a raised Notes / Repeats, never an instrument's own voices.
  return noteChainProblem(slots.map((slot) => (slot.slotId === slotId ? { moduleId, params: {} } : slot)));
}

/** What only a Notes Orbiter's World II and III hold: their instruments and the note chains in front. */
export function notesBand(rack: Rack | null | undefined): Array<{ dimension: DimensionId; slot: RackSlot }> {
  return (['II', 'III'] as const).flatMap((dimension) => rackOf(rack, 'world', dimension)
    .filter((slot) => rankOf(slot) <= RANK.instrument)
    .map((slot) => ({ dimension, slot })));
}

/** A rack with only its effects left: what an Audio Orbiter's World II and III keep. */
export const effectsOnly = <S extends Slot>(slots: readonly S[]): S[] => slots.filter((slot) => rankOf(slot) > RANK.instrument);

/** Why the module in `slotId` can't be removed, or null (`needsNotes`: the instrument, under a note chain). */
export function removeProblem(rack: Rack | null | undefined, body: BodyKey, dimension: DimensionId, slotId: string) {
  const slots = rackOf(rack, body, dimension);
  if (!slots.some((slot) => slot.slotId === slotId)) return 'noSlot' as const;
  return fixedProblem(rack, body, dimension, slotId) ?? noteChainProblem(slots.filter((slot) => slot.slotId !== slotId));
}
