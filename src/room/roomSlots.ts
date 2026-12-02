/**
 * Module edits in a room: what a player changes on a module while playing (a step, a pattern, a
 * drum hit or mute, a clip note, an Arpeggiator knob) reaches every peer, and a late joiner gets what
 * changed on top of the Orbiter every peer loads.
 *
 * - **One seam.** A voice's play surfaces write through its engine context's `editSlot` / `editClip`;
 *   in a room those ask this layer first. A player who doesn't hold the Orbiter, or whose room isn't
 *   playing, is refused at the write and nothing changes; an allowed edit goes on the wire as one
 *   message per slot (`/voice/<id>/slot/<dimension>/<slotId>`), whatever it carries.
 * - **Taps and knobs.** A tap is sent at once and takes no lease: the last one wins. A knob held is
 *   thinned to 30 a second with the last value always sent, and its values take a lease, as an axis
 *   does: while one hand is on it, another's write to it is refused (here, and by every receiver).
 * - **Every receiver fits what arrives** through the module's own model (`slotEdits.ts`) before it
 *   reaches the audio: a value from the wire never runs raw.
 * - **A Drum Sequencer's beats travel as the hits that changed**, and a late joiner's catch-up past
 *   what one message carries comes in parts.
 * - **What a generator makes of the edits is made on every peer** (a pattern switch waits for its beat
 *   on each peer's launcher): only the edit travels.
 * - **Clips travel by place** (`/voice/<id>/clip/<dimension>/<place>`), sent whole as a lane is; one
 *   past the message budget goes as parts (the clip with its first notes, then the rest), made into the
 *   clip once all are in. **A launch travels as which place plays and what waits for which beat**
 *   (`…/clip/<dimension>/launch`): every peer's own launcher makes the switch on that beat (at once when
 *   it heard it late), so the switch itself never travels. A joiner's snapshot carries the launch and,
 *   past the budget, the playing and waiting clips first; the rest come as clip messages after.
 * - **Automation lanes travel whole**, one message per lane (`/voice/<id>/automation/<dimension>/<address>`):
 *   a drawn one as the clip does (a drag thinned, the last always), a recorded one once, when its take
 *   ends. Every peer plays its copy from the beat; on a peer that doesn't hold the deck the room's
 *   write gate keeps it silent, and the holder's axis moves are what it hears.
 */
import { clipAddress, clipLaunchAddress, laneAddress, slotAddress } from './wire';
import {
  clipParts, fitClip, fitClipPart, fitClips, fitLanes, fitSlotEdit, drumBeatsOf, drumPatch, partsOf, wireSize,
  type DimensionEdits, type SlotContent, type SlotEdit, type VoiceEdits,
} from './slotEdits';
import { DRUM_SEQUENCER_ID } from '../rack/drumPattern';
import { fitLaunchState, launchStateOf, queuedClip, type ClipLaunchState, type NoteClipSet } from '../rack/clipSet';
import { CLIP_PLACES } from '../rack/constants';
import type { ModuleManifest } from '../audio/modules/schema';
import type { ClipNote, NoteClip } from '../rack/types';
import { fitLane, isAutomationAddress, type AutomationAddress, type AutomationLane } from '../audio/modules/automationPlayer';

/** A slot of a running chain, as the room reads it. */
export interface RunningSlot extends SlotContent {
  slotId: string;
}

/** What a voice's engine context offers the room. */
export interface SlotVoice {
  /** The chains the voice runs now, by dimension. */
  chains(): Readonly<Record<string, readonly RunningSlot[]>>;
  /** An edit fitted already, into the running slot: nothing is published. */
  apply(dimensionId: string, slotId: string, edit: SlotEdit): void;
  /** A place's clip, fitted already (null: emptied): nothing is published. */
  applyClip(dimensionId: string, place: number, clip: NoteClip | null): void;
  /** A launch, fitted already: which place plays and what waits. Nothing is published. */
  applyLaunch(dimensionId: string, launch: ClipLaunchState): void;
  /** A dimension's clip set as it runs. */
  clips(dimensionId: string): NoteClipSet;
  /** A lane fitted already (null: none): nothing is published. */
  applyLane(dimensionId: string, address: AutomationAddress, lane: AutomationLane | null): void;
  /** What the voice holds that its Orbiter didn't; null while it runs no Orbiter yet (nothing to say). */
  edits(): VoiceEdits | null;
  /**
   * Make a dimension the Orbiter's with these edits over it (fitted already); `manifest` names each
   * module's defaults, and a value `held` names (a hand on it now) is left as it is. `joining`: this
   * peer's first catch-up on the voice (it takes the launch whole; a peer already there keeps its own
   * where the snapshot may be older).
   */
  restore(dimensionId: string, edits: DimensionEdits, manifest: (moduleId: string) => ModuleManifest | null, held: (slotId: string, key: string) => boolean, joining: boolean): void;
  /** The chains changed. */
  subscribe(listener: () => void): () => void;
}

/** What the engine context asks before a player's edit runs. */
export interface SlotRoomLink {
  /** May the edit run here? False: refused, nothing changes. True: it runs, and in a room it is on its way. */
  edit(voiceId: string | null, dimensionId: string, slot: RunningSlot, edit: SlotEdit, held: boolean): boolean;
  /** One place's clip, whole (null: emptied); `held` while a drag draws it. */
  editClip(voiceId: string | null, dimensionId: string, place: number, clip: NoteClip | null, held: boolean): boolean;
  /** A launch named or taken back: which place plays and what waits for which beat. */
  editLaunch(voiceId: string | null, dimensionId: string, launch: ClipLaunchState): boolean;
  /** One automation lane, whole (null: none); `held` while a drag draws it. */
  editLane(voiceId: string | null, dimensionId: string, address: AutomationAddress, lane: AutomationLane | null, held: boolean): boolean;
  /** May this player edit the voice now (arming Rec asks; the take is sent when it ends)? */
  canEdit(voiceId: string | null): boolean;
}

const voices = new Map<string, SlotVoice>();
const voiceListeners = new Set<(voiceId: string) => void>();
let link: SlotRoomLink | null = null;

/** A voice's engine context, offered to the room. Returns the unbind, scoped to this binding. */
export function bindSlotVoice(voiceId: string, voice: SlotVoice): () => void {
  voices.set(voiceId, voice);
  voiceListeners.forEach((listener) => listener(voiceId));
  return () => {
    if (voices.get(voiceId) === voice) voices.delete(voiceId);
  };
}

/** The room's link, while a room is joined (null: edits are this player's alone). */
export const slotRoomLink = (): SlotRoomLink | null => link;

/** A room joined: its link. Returns the unbind, scoped to this link. */
export function setSlotRoomLink(next: SlotRoomLink): () => void {
  link = next;
  return () => {
    if (link === next) link = null;
  };
}

/** A value's lease name: one per slot and key, as an axis has one per axis. */
export const slotLeaseName = (slotId: string, key: string): string => `slot:${slotId}:${key}`;

/** A knob held: at most one message every this many ms (30 a second); the last value always lands. */
export const HELD_INTERVAL_MS = 33;
/**
 * What one message may carry of a slot's edits, in bytes. The relay takes 128 KB a message (a deck's
 * stored snapshot too); this leaves room for the rest of the snapshot and the envelope.
 */
export const EDITS_BUDGET = 96 * 1024;

export interface RoomSlotsDeps {
  /** In a room at all: outside one, every edit is this player's alone. */
  active(): boolean;
  /** The room is playing: edits are on the wire. */
  playing(): boolean;
  /** Does this player hold the voice? */
  canEdit(voiceId: string): boolean;
  /** Is this value free for this player (no other hand on it)? */
  leaseFree(voiceId: string, name: string, dimensionId: string): boolean;
  /** Is any hand on this value now (ours too)? A snapshot never moves it under one. */
  heldByAnyone(voiceId: string, name: string, dimensionId: string): boolean;
  /** Fold a relayed value write into the leases; false: another hand holds it. */
  fold(wireId: string, name: string, dimensionId: string, clientId: string | null, intent: 'live' | 'commit', rt: number): boolean;
  wireIdForVoice(voiceId: string): string | null;
  voiceForWire(wireId: string): string | null;
  manifest(moduleId: string): ModuleManifest | null;
  send(address: string, args: unknown[], intent: 'live' | 'commit'): void;
  /** A joiner whose catch-up came in part asks the deck's holders for the rest. */
  requestParts(wireId: string): void;
  now(): number;
  setTimer?(run: () => void, ms: number): unknown;
  clearTimer?(timer: unknown): void;
}

/** A slot edit relayed to this client. */
export interface RelayedSlot {
  wireId: string;
  dimensionId: string;
  slotId: string;
  args: unknown;
  clientId: string | null;
  mine: boolean;
  intent: 'live' | 'commit';
  rt: number;
}

export interface RoomSlots {
  link: SlotRoomLink;
  receiveSlot(message: RelayedSlot): void;
  receiveClip(wireId: string, dimensionId: string, place: number, args: unknown, mine: boolean): void;
  receiveLaunch(wireId: string, dimensionId: string, args: unknown, mine: boolean): void;
  receiveLane(wireId: string, dimensionId: string, address: string, args: unknown, mine: boolean): void;
  /** A deck's edits for its snapshot, within the budget; a slot whose beats don't fit says `partial`. */
  snapshot(voiceId: string): VoiceEdits | null;
  /** A deck's snapshot edits arrived: applied as soon as the voice runs those dimensions. */
  restore(voiceId: string, edits: unknown): void;
  /** Send what a snapshot couldn't carry (beats in parts, lanes, clips), to a joiner who asked. */
  sendParts(voiceId: string): void;
  dispose(): void;
}

interface Pending {
  timer: unknown;
  values: Record<string, number | string>;
  lastSent: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function createRoomSlots(deps: RoomSlotsDeps): RoomSlots {
  const setTimer = deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  /** Thinned knob values waiting, by wire, dimension and slot. */
  const held = new Map<string, Pending>();
  /** Snapshot edits waiting for their voice (or its dimensions) to run, by voice. */
  const waiting = new Map<string, VoiceEdits>();
  const waitingOff = new Map<string, () => void>();
  /**
   * Dimensions restored once already, by voice and dimension: only a dimension's first catch-up (a join)
   * takes the launch whole and asks for what comes in parts.
   */
  const caughtUp = new Set<string>();
  /** A big clip's parts coming in, by wire, dimension and place: made into the clip once all are. */
  const assembling = new Map<string, { id: string; n: number; since: number; parts: (Record<string, unknown> | undefined)[] }>();
  /** A send whose parts stopped coming (its sender gone mid-way) is let go after this long. */
  const ASSEMBLY_MS = 10_000;
  let sends = 0;

  const keyOf = (wireId: string, dimensionId: string, slotId: string) => `${wireId}\u0000${dimensionId}\u0000${slotId}`;

  function sendSlot(wireId: string, dimensionId: string, slotId: string, edit: SlotEdit, intent: 'live' | 'commit'): void {
    const address = slotAddress(wireId, dimensionId, slotId);
    if (!edit.beats || wireSize(edit) <= EDITS_BUDGET) {
      deps.send(address, [edit], intent);
      return;
    }
    // Beats past one message: the rest of the edit with the first part, then the others.
    const [first, ...rest] = partsOf(edit.beats, EDITS_BUDGET);
    deps.send(address, [{ ...edit, beats: first }], intent);
    rest.forEach((beats) => deps.send(address, [{ beats }], intent));
  }

  function flush(key: string, wireId: string, dimensionId: string, slotId: string, intent: 'live' | 'commit', extra?: SlotEdit): void {
    const pending = held.get(key);
    if (pending?.timer != null) clearTimer(pending.timer);
    const values = { ...pending?.values, ...extra?.values };
    const edit: SlotEdit = { ...extra };
    delete edit.values;
    if (Object.keys(values).length) edit.values = values;
    if (intent === 'commit') held.delete(key);
    else held.set(key, { timer: null, values: {}, lastSent: deps.now() });
    if (Object.keys(edit).length) sendSlot(wireId, dimensionId, slotId, edit, intent);
  }

  /** The edit as it travels: a Drum Sequencer's pattern as the hits that changed. */
  function wireEdit(slot: RunningSlot, edit: SlotEdit): SlotEdit {
    if (slot.moduleId !== DRUM_SEQUENCER_ID || !('pattern' in edit)) return edit;
    const { pattern, ...rest } = edit;
    const beats = drumPatch(drumBeatsOf(slot.pattern), drumBeatsOf(pattern));
    return beats.length ? { ...rest, beats } : rest;
  }

  /** Is this player in a position to edit the voice now (and where does it go)? */
  function gate(voiceId: string | null): { local: true } | { wireId: string } | null {
    if (!deps.active()) return { local: true };
    if (!deps.playing() || voiceId == null || !deps.canEdit(voiceId)) return null;
    const wireId = deps.wireIdForVoice(voiceId);
    return wireId === null ? null : { wireId };
  }

  /**
   * Something sent whole (a clip, a lane): a release at once; a drag as it is then, at most 30 times a
   * second, the last always.
   */
  function sendWhole(key: string, address: string, whole: unknown, isHeld: boolean, carry: (intent: 'live' | 'commit') => void = (intent) => deps.send(address, [whole], intent)): void {
    const pending = held.get(key) ?? { timer: null, values: {}, lastSent: -Infinity };
    if (pending.timer != null) clearTimer(pending.timer);
    held.delete(key);
    const send = () => carry(isHeld ? 'live' : 'commit');
    const wait = pending.lastSent + HELD_INTERVAL_MS - deps.now();
    if (!isHeld || wait <= 0) {
      send();
      if (isHeld) held.set(key, { timer: null, values: {}, lastSent: deps.now() });
      return;
    }
    const next: Pending = { timer: null, values: {}, lastSent: pending.lastSent };
    next.timer = setTimer(() => {
      if (held.get(key) !== next) return;
      held.set(key, { timer: null, values: {}, lastSent: deps.now() });
      send();
    }, wait);
    held.set(key, next);
  }

  /** A place's clip on the wire: whole, or in parts past the budget. */
  function sendClip(wireId: string, dimensionId: string, place: number, clip: NoteClip | null, intent: 'live' | 'commit'): void {
    const address = clipAddress(wireId, dimensionId, place);
    sends += 1;
    for (const args of clipParts(clip, EDITS_BUDGET, `${deps.now().toString(36)}.${sends}`)) deps.send(address, args, intent);
  }

  const link: SlotRoomLink = {
    edit(voiceId, dimensionId, slot, edit, isHeld) {
      const where = gate(voiceId);
      if (!where) return false;
      if ('local' in where) return true;
      for (const key of Object.keys(edit.values ?? {})) {
        if (!deps.leaseFree(voiceId!, slotLeaseName(slot.slotId, key), dimensionId)) return false;
      }
      const sent = wireEdit(slot, edit);
      const key = keyOf(where.wireId, dimensionId, slot.slotId);
      const onlyValues = Object.keys(sent).every((field) => field === 'values');
      if (!isHeld || !onlyValues) {
        flush(key, where.wireId, dimensionId, slot.slotId, isHeld ? 'live' : 'commit', sent);
        return true;
      }
      // A knob held: its values gather and go at most 30 times a second, the last always.
      const pending = held.get(key) ?? { timer: null, values: {}, lastSent: -Infinity };
      pending.values = { ...pending.values, ...sent.values };
      held.set(key, pending);
      const wait = pending.lastSent + HELD_INTERVAL_MS - deps.now();
      if (wait <= 0) flush(key, where.wireId, dimensionId, slot.slotId, 'live');
      else if (pending.timer == null) {
        pending.timer = setTimer(() => {
          pending.timer = null;
          if (held.get(key) === pending) flush(key, where.wireId, dimensionId, slot.slotId, 'live');
        }, wait);
      }
      return true;
    },
    editClip(voiceId, dimensionId, place, clip, isHeld) {
      const where = gate(voiceId);
      if (!where) return false;
      if (!('local' in where)) {
        const { wireId } = where;
        sendWhole(keyOf(wireId, dimensionId, `\u0001clip:${place}`), clipAddress(wireId, dimensionId, place), clip, isHeld, (intent) => sendClip(wireId, dimensionId, place, clip, intent));
      }
      return true;
    },
    editLaunch(voiceId, dimensionId, launch) {
      const where = gate(voiceId);
      if (!where) return false;
      if (!('local' in where)) deps.send(clipLaunchAddress(where.wireId, dimensionId), [launch], 'commit');
      return true;
    },
    editLane(voiceId, dimensionId, address, lane, isHeld) {
      const where = gate(voiceId);
      if (!where) return false;
      if (!('local' in where)) sendWhole(keyOf(where.wireId, dimensionId, `\u0001lane:${address}`), laneAddress(where.wireId, dimensionId, address), lane, isHeld);
      return true;
    },
    canEdit: (voiceId) => gate(voiceId) !== null,
  };

  /** The running slot a relayed edit is for, on this peer. */
  function slotFor(wireId: string, dimensionId: string, slotId: string): { voice: SlotVoice; slot: RunningSlot } | null {
    const voiceId = deps.voiceForWire(wireId);
    const voice = voiceId === null ? undefined : voices.get(voiceId);
    const slot = voice?.chains()[dimensionId]?.find((s) => s.slotId === slotId);
    return voice && slot ? { voice, slot } : null;
  }

  function fitDimension(voice: SlotVoice, dimensionId: string, raw: unknown): DimensionEdits | null {
    const chain = voice.chains()[dimensionId];
    if (!chain || !isObject(raw)) return null;
    const slots: Record<string, SlotEdit> = {};
    const given = isObject(raw.slots) ? raw.slots : {};
    for (const slot of chain) {
      const edit = given[slot.slotId];
      if (!isObject(edit)) continue;
      const fitted = fitSlotEdit(slot.moduleId, deps.manifest(slot.moduleId), edit) ?? {};
      // A slot whose beats come in parts keeps the beats it has until they do.
      if (edit.partial === true) fitted.partial = true;
      slots[slot.slotId] = fitted;
    }
    const out: DimensionEdits = { slots };
    if ('clips' in raw) out.clips = fitClips(raw.clips);
    if (raw.clipsPartial === true) out.clipsPartial = true;
    if ('launch' in raw) {
      const launch = fitLaunchState(raw.launch);
      if (launch) out.launch = launch;
    }
    if ('automation' in raw) out.automation = fitLanes(raw.automation);
    if (raw.automationPartial === true) out.automationPartial = true;
    return out;
  }

  function tryRestore(voiceId: string): void {
    const edits = waiting.get(voiceId);
    const voice = voices.get(voiceId);
    if (!edits || !voice) return;
    const chains = voice.chains();
    let partial = false;
    for (const [dimensionId, raw] of Object.entries(edits)) {
      if (!chains[dimensionId]) continue;
      const fitted = fitDimension(voice, dimensionId, raw);
      delete edits[dimensionId];
      if (!fitted) continue;
      const seen = `${voiceId}\u0000${dimensionId}`;
      const joining = !caughtUp.has(seen);
      caughtUp.add(seen);
      voice.restore(dimensionId, fitted, deps.manifest, (slotId, key) => deps.heldByAnyone(voiceId, slotLeaseName(slotId, key), dimensionId), joining);
      // Only a joiner asks: a peer already there has the rest, and asking on every refresh would have
      // the holders answer with a snapshot that is partial again, for ever.
      if (joining && (fitted.automationPartial || fitted.clipsPartial || Object.values(fitted.slots).some((slot) => slot.partial))) partial = true;
    }
    if (partial) {
      const wireId = deps.wireIdForVoice(voiceId);
      if (wireId !== null) deps.requestParts(wireId);
    }
    if (Object.keys(edits).length) {
      // Dimensions the voice doesn't run yet: once it does.
      if (!waitingOff.has(voiceId)) waitingOff.set(voiceId, voice.subscribe(() => tryRestore(voiceId)));
      return;
    }
    waiting.delete(voiceId);
    waitingOff.get(voiceId)?.();
    waitingOff.delete(voiceId);
  }

  const onVoice = (voiceId: string) => {
    waitingOff.get(voiceId)?.();
    waitingOff.delete(voiceId);
    tryRestore(voiceId);
  };
  voiceListeners.add(onVoice);

  /** Every Drum Sequencer slot's beats in the deck's edits, largest first. */
  const beatsOf = (edits: VoiceEdits) => Object.entries(edits).flatMap(([dimensionId, dimension]) => Object.entries(dimension.slots)
    .filter(([, edit]) => edit.beats)
    .map(([slotId, edit]) => ({ dimensionId, slotId, edit, size: wireSize(edit.beats) })))
    .sort((a, b) => b.size - a.size);

  /** Every lane in the deck's edits, largest first. */
  const lanesOf = (edits: VoiceEdits) => Object.values(edits).flatMap((dimension) => Object.entries(dimension.automation ?? {})
    .map(([address, lane]) => ({ dimension, address, size: wireSize(lane) })))
    .sort((a, b) => b.size - a.size);

  /**
   * Every clip in the deck's edits, largest first; the ones that play or wait (`firstOnes`) after the
   * others, so a snapshot keeps them longest.
   */
  const clipsOf = (voice: SlotVoice, edits: VoiceEdits) => Object.entries(edits).flatMap(([dimensionId, dimension]) => {
    const set = voice.clips(dimensionId);
    const queued = queuedClip(set);
    return Object.entries(dimension.clips ?? {}).map(([place, clip]) => ({
      dimension,
      place: Number(place),
      size: wireSize(clip),
      kept: Number(place) === set.playing || Number(place) === queued?.next,
    }));
  }).sort((a, b) => Number(a.kept) - Number(b.kept) || b.size - a.size);

  /**
   * The deck's edits within the budget: the clips that neither play nor wait go first (they come as clip
   * messages to a joiner who asks), then the largest beats (in parts), the largest lanes, and last the
   * playing and waiting clips, until the rest fits.
   */
  function measured(voiceId: string): VoiceEdits | null {
    const voice = voices.get(voiceId);
    const edits = voice?.edits();
    if (!voice || !edits) return null;
    let size = wireSize(edits);
    const clips = size > EDITS_BUDGET ? clipsOf(voice, edits) : [];
    const dropClip = ({ dimension, place, size: bytes }: (typeof clips)[number]) => {
      delete dimension.clips![place];
      dimension.clipsPartial = true;
      size -= bytes;
    };
    for (const clip of clips) {
      if (size <= EDITS_BUDGET || clip.kept) break;
      dropClip(clip);
    }
    for (const { edit, size: beats } of size > EDITS_BUDGET ? beatsOf(edits) : []) {
      if (size <= EDITS_BUDGET) break;
      delete edit.beats;
      edit.partial = true;
      size -= beats;
    }
    // Then the largest lanes: they come as lane messages to a joiner who asks.
    for (const { dimension, address, size: bytes } of size > EDITS_BUDGET ? lanesOf(edits) : []) {
      if (size <= EDITS_BUDGET) break;
      delete dimension.automation![address];
      dimension.automationPartial = true;
      size -= bytes;
    }
    for (const clip of clips) {
      if (size <= EDITS_BUDGET) break;
      if (clip.kept) dropClip(clip);
    }
    return edits;
  }

  return {
    link,

    receiveSlot({ wireId, dimensionId, slotId, args, clientId, mine, intent, rt }) {
      const raw = Array.isArray(args) ? args[0] : null;
      if (!isObject(raw)) return;
      // Every write folds, ours too: every client must read the same holds out of the same stream.
      const refused = new Set<string>();
      for (const key of isObject(raw.values) ? Object.keys(raw.values) : []) {
        if (!deps.fold(wireId, slotLeaseName(slotId, key), dimensionId, clientId, intent, rt)) refused.add(key);
      }
      if (mine) return;
      const target = slotFor(wireId, dimensionId, slotId);
      if (!target) return;
      const values = isObject(raw.values) ? Object.fromEntries(Object.entries(raw.values).filter(([key]) => !refused.has(key))) : undefined;
      const edit = fitSlotEdit(target.slot.moduleId, deps.manifest(target.slot.moduleId), { ...raw, ...(values ? { values } : {}) });
      if (edit) target.voice.apply(dimensionId, slotId, edit);
    },

    receiveClip(wireId, dimensionId, place, args, mine) {
      if (mine || !Array.isArray(args)) return;
      const voiceId = deps.voiceForWire(wireId);
      const voice = voiceId === null ? undefined : voices.get(voiceId);
      if (!voice || !(place >= 0 && place < CLIP_PLACES)) return;
      const key = keyOf(wireId, dimensionId, `\u0001clip:${place}`);
      const now = deps.now();
      assembling.forEach((held, k) => { if (now - held.since > ASSEMBLY_MS) assembling.delete(k); });
      const part = args.length > 1 ? fitClipPart(args[1]) : null;
      // A part this peer can't read: nothing of it is a clip.
      if (args.length > 1 && !part) return;
      if (!part) {
        // Whole: whatever was coming in parts for the place is overtaken.
        assembling.delete(key);
        voice.applyClip(dimensionId, place, fitClip(args[0]));
        return;
      }
      if (!isObject(args[0])) return;
      let held = assembling.get(key);
      if (part.i === 0) assembling.set(key, held = { id: part.id, n: part.n, since: now, parts: [] });
      // A part of a send this peer didn't hear begin (or one overtaken since): nothing to add it to.
      if (!held || held.id !== part.id || held.n !== part.n) return;
      held.parts[part.i] = args[0];
      if (held.parts.filter(Boolean).length < held.n) return;
      assembling.delete(key);
      const [head, ...rest] = held.parts as Record<string, unknown>[];
      const notes = [head, ...rest].flatMap((p) => (Array.isArray(p.notes) ? p.notes as ClipNote[] : []));
      voice.applyClip(dimensionId, place, fitClip({ ...head, notes }));
    },

    receiveLaunch(wireId, dimensionId, args, mine) {
      if (mine || !Array.isArray(args)) return;
      const voiceId = deps.voiceForWire(wireId);
      const voice = voiceId === null ? undefined : voices.get(voiceId);
      const launch = fitLaunchState(args[0]);
      if (voice && launch) voice.applyLaunch(dimensionId, launch);
    },

    receiveLane(wireId, dimensionId, address, args, mine) {
      if (mine || !Array.isArray(args) || !isAutomationAddress(address)) return;
      const voiceId = deps.voiceForWire(wireId);
      const voice = voiceId === null ? undefined : voices.get(voiceId);
      // A lane that isn't one (or null) clears it: what the sender has is no lane.
      voice?.applyLane(dimensionId, address, fitLane(args[0]));
    },

    snapshot(voiceId) {
      return measured(voiceId);
    },

    restore(voiceId, edits) {
      if (!isObject(edits)) return;
      waiting.set(voiceId, { ...edits } as VoiceEdits);
      tryRestore(voiceId);
    },

    sendParts(voiceId) {
      const wireId = deps.wireIdForVoice(voiceId);
      const edits = voices.get(voiceId)?.edits();
      if (wireId === null || !edits || wireSize(edits) <= EDITS_BUDGET) return;
      // Every slot's beats as they are now, not only the ones a snapshot held back then: a hit patch
      // changes nothing on a peer that has them, and the slots held back may have changed since.
      for (const { dimensionId, slotId, edit } of beatsOf(edits)) {
        for (const part of partsOf(edit.beats!, EDITS_BUDGET)) deps.send(slotAddress(wireId, dimensionId, slotId), [{ beats: part }], 'commit');
      }
      // And every lane, each its own message (a lane fits one: it is compacted when recorded), and every
      // clip that differs, by place (a big one in parts), then the launch: a snapshot that left out the
      // playing or waiting clip left the joiner with nothing there to play, and this puts it back.
      const voice = voices.get(voiceId)!;
      for (const [dimensionId, dimension] of Object.entries(edits)) {
        for (const [address, lane] of Object.entries(dimension.automation ?? {})) deps.send(laneAddress(wireId, dimensionId, address), [lane], 'commit');
        const places = Object.entries(dimension.clips ?? {});
        for (const [place, clip] of places) sendClip(wireId, dimensionId, Number(place), clip, 'commit');
        if (places.length) deps.send(clipLaunchAddress(wireId, dimensionId), [launchStateOf(voice.clips(dimensionId))], 'commit');
      }
    },

    dispose() {
      held.forEach((pending) => { if (pending.timer != null) clearTimer(pending.timer); });
      held.clear();
      waitingOff.forEach((off) => off());
      waitingOff.clear();
      waiting.clear();
      caughtUp.clear();
      assembling.clear();
      voiceListeners.delete(onVoice);
    },
  };
}
