/**
 * The lane budget: how many note lanes reach a head's instrument (its polyphony, times every generator
 * and MIDI effect that adds notes), and what each lanes-out module (an echo's Repeats) may add. The
 * Studio's rack rules (rackKinds.ts) and the module embed both read it, so a limit is the same
 * wherever a module plays. The panel turns a share into the knob's limit (`laneMost` in panel.ts).
 */
import { MODULE_CATALOG } from './catalog';
import type { RackSlot } from '../../rack/types';
import { MAX_NOTE_LANES } from '../../rack/constants';
import { POLYPHONY_KEY } from './schema';

/** What the lane budget reads of a slot: its module, and its values where they set the lanes. */
type Slot = Pick<RackSlot, 'moduleId'> & Partial<Pick<RackSlot, 'moduleVersion' | 'params'>>;

/** A generator or MIDI effect: it sits before the instrument and may add notes. */
const isNoteModule = (slot: Slot): boolean => {
  const kind = MODULE_CATALOG.get(slot.moduleId)?.kind;
  return kind === 'generator' || kind === 'midi';
};

// A slot that carries no version is read at the active one: what the Studio shows is always at it, and
// reading it as missing would make a notes instrument look like it plays none.
const notesOf = (slot: Slot) => MODULE_CATALOG.resolveNotes(
  slot.moduleId, slot.moduleVersion ?? MODULE_CATALOG.get(slot.moduleId)?.version ?? null, slot.params ?? {},
);

/**
 * The head as the budget reads it, once: where its instrument is, the voices it plays, the notes the
 * generators and MIDI effects before it make of each (`multiplier`), and the copies each voice runs
 * (unison, 1 without). Null when the instrument plays no notes, or there is none.
 */
function headOf(slots: readonly Slot[]) {
  const at = slots.findIndex((slot) => MODULE_CATALOG.get(slot.moduleId)?.kind === 'instrument');
  const notes = at < 0 ? undefined : notesOf(slots[at]);
  if (!notes || !('polyphony' in notes)) return null;
  const multiplier = slots.reduce((product, slot) => {
    const own = isNoteModule(slot) ? notesOf(slot) : undefined;
    return product * (own && 'lanesPerLane' in own ? own.lanesPerLane : 1);
  }, 1);
  const copies = 'copies' in notes ? notes.copies ?? 1 : 1;
  return { at, polyphony: notes.polyphony, multiplier, copies };
}

/**
 * The note lanes reaching the rack's instrument: its polyphony, times every generator and MIDI effect
 * that adds notes. Null when the instrument plays no notes, or there is none.
 */
export function noteLanes(slots: readonly Slot[]): number | null {
  const head = headOf(slots);
  return head && head.polyphony * head.multiplier;
}

/**
 * What the head spends of MAX_NOTE_LANES: its note lanes, each running the instrument's unison copies.
 * The one count the Studio's rules, lane fitting and the validator compare with the budget.
 */
export function budgetLanes(slots: readonly Slot[]): number | null {
  const head = headOf(slots);
  return head && head.polyphony * head.multiplier * head.copies;
}

/**
 * For each module whose lanes out follow a parameter (an echo's Repeats), by slot: what the rest of
 * the head spends of the budget for each lane it puts out per lane in (the budget lanes, divided by
 * its own share). It may set that parameter only as far as this leaves room for. Empty outside a
 * notes head.
 */
export function laneShares(slots: readonly (Slot & { slotId: string })[]): Record<string, number> {
  const lanes = budgetLanes(slots);
  const shares: Record<string, number> = {};
  if (lanes === null) return shares;
  for (const slot of slots) {
    if (typeof MODULE_CATALOG.get(slot.moduleId)?.manifest.lanesOut !== 'object') continue;
    const own = notesOf(slot);
    if (own && 'lanesPerLane' in own) shares[slot.slotId] = lanes / own.lanesPerLane;
  }
  return shares;
}

/** What lane fitting did: the instrument's slot, and its Voices before (as set) and after. */
export interface VoicesFit<S> {
  slots: S[];
  instrument: string | undefined;
  from: number;
  to: number;
}

/**
 * Lane fitting (MIDI standard §2): a Studio edit that takes the head past the lane budget (adding a
 * chord or an echo, raising its Notes or Repeats, loading a module preset into one slot) lowers the
 * instrument's Voices to the most that fits, ⌊MAX_NOTE_LANES ÷ (the chain's multiplier × the
 * instrument's unison copies)⌋, in the same edit. The rack after it, and what moved; null when the
 * head already fits, plays no notes, or can't fit even one voice. Never applied to a rack that arrives
 * whole (an import, a body or Orbiter preset): the validator refuses that one.
 */
export function fitVoices<S extends Slot & { slotId?: string }>(slots: readonly S[]): VoicesFit<S> | null {
  const head = headOf(slots);
  if (!head || head.polyphony * head.multiplier * head.copies <= MAX_NOTE_LANES) return null;
  const to = Math.floor(MAX_NOTE_LANES / (head.multiplier * head.copies));
  if (to < 1) return null;
  // Before, as the knob showed it: the stored Voices, which unison may already have capped in play.
  const stored = slots[head.at].params?.[POLYPHONY_KEY];
  const from = typeof stored === 'number' ? stored : head.polyphony;
  const fitted = slots.map((slot, i) => (i === head.at ? { ...slot, params: { ...slot.params, [POLYPHONY_KEY]: to } } : slot));
  return { slots: fitted, instrument: slots[head.at].slotId, from, to };
}

/**
 * What a lanes-out parameter (Notes, Repeats) may multiply in the Studio, by slot: the rest of the
 * head's share with the instrument at one voice, since lane fitting lowers Voices to make room. The
 * module embed, whose instrument is fixed, keeps `laneShares`.
 */
export function fittedLaneShares(slots: readonly (Slot & { slotId: string })[]): Record<string, number> {
  const head = headOf(slots);
  if (!head) return {};
  return Object.fromEntries(Object.entries(laneShares(slots)).map(([slotId, share]) => [slotId, share / head.polyphony]));
}

/**
 * What each generator or MIDI effect's screen reads of the lanes (`context.lanes`, display only): the
 * instrument's Voices and the multiplier of the note modules before it. Empty outside a notes head.
 */
export function laneContexts(slots: readonly (Slot & { slotId: string })[]): Record<string, { voices: number; upstream: number }> {
  const instrument = slots.find((slot) => MODULE_CATALOG.get(slot.moduleId)?.kind === 'instrument');
  const notes = instrument ? notesOf(instrument) : undefined;
  const out: Record<string, { voices: number; upstream: number }> = {};
  if (!notes || !('polyphony' in notes)) return out;
  let upstream = 1;
  for (const slot of slots) {
    if (!isNoteModule(slot)) continue;
    out[slot.slotId] = { voices: notes.polyphony, upstream };
    const own = notesOf(slot);
    upstream *= own && 'lanesPerLane' in own ? own.lanesPerLane : 1;
  }
  return out;
}
