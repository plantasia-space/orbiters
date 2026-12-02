/**
 * @file src/ui/react/engine/playHistory.ts
 * @description A voice's undo / redo in play: the content a player builds while playing (automation
 * lanes, the piano roll clip, a module's pattern and values, the Star's Main mix) and where the track plays from (its loop
 * range, the cue, the downbeat), one step per edit.
 *
 * The stacks are the Studio's (`createHistory`). What differs is what a step holds: not the whole
 * voice but the one piece an edit replaced (some lanes of a dimension, a clip, some of a slot's
 * values), so an undo puts back only that, and never what another player changed meanwhile.
 * Live edits happen as they are made, so a gesture's step is what stood before its first preview.
 *
 * An undo or a redo is a new edit: it goes out through the same writes (and so the same room gate) as
 * the edit it takes back. Refused there, the step stays where it was.
 */
import { cloneJson, createHistory } from 'entangled-worlds-orbiters-shared/studio';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { findParam } from '../../../audio/modules/schema';
import type { AutomationAddress, AutomationLane } from '../../../audio/modules/automationPlayer';
import { sameContent, type SlotEdit } from '../../../room/slotEdits';
import type { Clip, NoteClip } from '../../../rack/types';
import { clipAt } from '../../../rack/clipSet';
import type { MixerValues } from '../../../audio/mainBus';
import type { MixSwitchKind } from '../../../audio/mixSwitches';
import type { EngineDeck, EngineModules, EngineWaveformData, WaveformLoopRange } from './engineTypes';

/** The surfaces of a voice the history reads and writes. */
export interface HistoryVoice {
  modules: EngineModules;
  waveformData: EngineWaveformData;
  deck: EngineDeck;
}

/** What an edit replaced, by where it is. */
export type PlayPiece =
  | { kind: 'lanes'; dimension: string; addresses: AutomationAddress[] }
  | { kind: 'clip'; dimension: string; place: number }
  /** Every place of some dimensions' clip sets, as one step: a clip grid edit (clips moved, copied, a scene row gone). */
  | { kind: 'clips'; dimensions: string[] }
  | { kind: 'slot'; dimension: string; slot: string; pattern: boolean; keys: string[] }
  | { kind: 'mixer'; keys: (keyof MixerValues)[] }
  /** Solos or Mutes set together (a ⌘-click): Channels by their slots, and the Main mix's keys. */
  | { kind: 'switches'; key: MixSwitchKind; slots: { dimension: string; slot: string }[]; mixer: (keyof MixerValues)[] }
  | { kind: 'loop' }
  | { kind: 'cue' }
  | { kind: 'downbeat' }
  /** Pieces edited as one (a REC take: its clips, its beats, its lanes), undone together. */
  | { kind: 'group'; pieces: PlayPiece[] };

type SlotContent = { pattern?: SlotEdit['pattern']; values: Record<string, number | string> };
type LoopContent = { range: WaveformLoopRange | null; active: boolean };
/** Each Channel's switch by `dimension|slot`, and the Main mix's. */
type SwitchesContent = { slots: Record<string, string>; mixer: Partial<MixerValues> };
/** Each dimension's places and the one that plays, by dimension. */
type ClipsContent = Record<string, { clips: (NoteClip | null)[]; playing: number | null }>;
type PieceValue = Record<string, AutomationLane | null> | ClipsContent | Clip | null | SlotContent | LoopContent | Partial<MixerValues> | SwitchesContent | number | PieceValue[];

interface Step {
  piece: PlayPiece;
  /** What the step puts back. */
  value: PieceValue;
  /** What stood there once the step was made: anything else now is someone else's since. */
  after: PieceValue;
}

export interface PlayHistoryState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface PlayHistory {
  /**
   * Run an edit of `piece` (`write`, false when refused). A preview keeps what stood before the first
   * of its gesture; a commit that lands is one step from there, unless it changed nothing.
   */
  edit(piece: PlayPiece, preview: boolean, write: () => boolean): boolean;
  /** An edit made elsewhere (a take) landed: one step back to `before`. */
  record(piece: PlayPiece, before: PieceValue): void;
  /** Run `edits`: the steps they make are one step (a REC take ending commits each piece it wrote). */
  group<T>(edits: () => T): T;
  /**
   * False: nothing to take back, the room refused it (the step stays), or it is gone: its module was
   * removed, or the piece changed since (another player's edit), and the step is dropped.
   */
  undo(): boolean;
  redo(): boolean;
  state(): PlayHistoryState;
  subscribe(listener: (state: PlayHistoryState) => void): () => void;
  clear(): void;
}

const MAX_STEPS = 60;

const pieceKey = (piece: PlayPiece): string =>
  piece.kind === 'group' ? `group|${piece.pieces.map(pieceKey).join(';')}`
  : piece.kind === 'lanes' ? `lanes|${piece.dimension}|${piece.addresses.join(',')}`
    : piece.kind === 'clip' ? `clip|${piece.dimension}|${piece.place}`
      : piece.kind === 'clips' ? `clips|${piece.dimensions.join(',')}`
      : piece.kind === 'slot' ? `slot|${piece.dimension}|${piece.slot}|${piece.pattern}|${piece.keys.join(',')}`
        : piece.kind === 'mixer' ? `mixer|${piece.keys.join(',')}`
          : piece.kind === 'switches' ? `switches|${piece.key}` : piece.kind;

const same = (a: unknown, b: unknown) => sameContent(a ?? null, b ?? null);

/** The piece a slot edit touches: its pattern (beats are its pattern too) and the values it writes. */
export function slotPiece(dimension: string, slot: string, edit: SlotEdit): PlayPiece | null {
  const pattern = 'pattern' in edit || !!edit.beats?.length;
  const keys = Object.keys(edit.values ?? {}).sort();
  return pattern || keys.length ? { kind: 'slot', dimension, slot, pattern, keys } : null;
}

function read(voice: HistoryVoice, piece: PlayPiece): PieceValue {
  const { modules, waveformData } = voice;
  if (piece.kind === 'group') return piece.pieces.map((one) => read(voice, one));
  if (piece.kind === 'loop') return { range: cloneJson(waveformData.getLoopRangeSec()), active: waveformData.isLoopActive() };
  if (piece.kind === 'cue') return waveformData.getStartPositionSec();
  if (piece.kind === 'downbeat') return waveformData.getGridMarkerSec();
  if (piece.kind === 'clip') return cloneJson(clipAt(modules.getClips(piece.dimension), piece.place));
  if (piece.kind === 'clips') {
    return Object.fromEntries(piece.dimensions.map((dimension) => {
      const set = modules.getClips(dimension);
      return [dimension, { clips: cloneJson(set.clips), playing: set.playing }];
    }));
  }
  if (piece.kind === 'mixer') {
    const mixer = modules.getMixer();
    return Object.fromEntries(piece.keys.map((key) => [key, mixer[key]]));
  }
  if (piece.kind === 'switches') {
    const mixer = modules.getMixer();
    const chains = modules.getChains();
    return {
      slots: Object.fromEntries(piece.slots.map(({ dimension, slot }) => [`${dimension}|${slot}`, String(chains[dimension]?.find((s) => s.slotId === slot)?.params?.[piece.key] ?? 'off')])),
      mixer: Object.fromEntries(piece.mixer.map((key) => [key, mixer[key]])),
    };
  }
  if (piece.kind === 'lanes') {
    const lanes = modules.getAutomation(piece.dimension);
    return Object.fromEntries(piece.addresses.map((address) => [address, cloneJson(lanes[address] ?? null)]));
  }
  const slot = modules.getChains()[piece.dimension]?.find((s) => s.slotId === piece.slot);
  const manifest = slot ? MODULE_CATALOG.get(slot.moduleId)?.manifest : undefined;
  const values: Record<string, number | string> = {};
  for (const key of piece.keys) {
    // A value the slot never stored stands at the module's default.
    const value = slot?.params?.[key] ?? findParam(manifest, key)?.default;
    if (value !== undefined) values[key] = value;
  }
  return piece.pattern ? { pattern: cloneJson(slot?.pattern ?? null), values } : { values };
}

/** Put a piece back, through the voice's gated writes. False: refused (a room's), nothing changed. */
function write(voice: HistoryVoice, piece: PlayPiece, value: PieceValue): boolean {
  const { modules, waveformData } = voice;
  if (piece.kind === 'group') return piece.pieces.map((one, i) => write(voice, one, (value as PieceValue[])[i])).some(Boolean);
  if (piece.kind === 'loop') {
    const { range, active } = value as LoopContent;
    waveformData.setLoopSec(range);
    // Its on / off as it was (with no range too: a track loops by default before its first play), then
    // said as a change the panel did not make, so it re-reads and the loop is saved as the player's.
    waveformData.setLoopActive(active);
    waveformData.broadcastLoopToggle(active, 'transport');
    return true;
  }
  if (piece.kind === 'cue') {
    waveformData.setStartPositionSec(value as number);
    return true;
  }
  if (piece.kind === 'downbeat') {
    // As the GRID gesture does: moved (false: the room refused it), then saved.
    if (!waveformData.setGridMarkerSec(value as number)) return false;
    voice.deck.commitGridMarker(value as number);
    return true;
  }
  if (piece.kind === 'clip') {
    // Put back as it was: a name or start marker it had none of is cleared, not kept.
    const clip = cloneJson(value as Clip | null);
    return modules.editClip(piece.dimension, clip, { place: piece.place, given: { name: undefined, start: undefined, ...clip } });
  }
  if (piece.kind === 'clips') {
    const content = value as ClipsContent;
    // As it stood, the place that played too: a lane the edit stopped plays again.
    return modules.setClipSets(piece.dimensions.map((dimension) => ({ dimensionId: dimension, clips: cloneJson(content[dimension]?.clips ?? []), playing: content[dimension]?.playing ?? null })));
  }
  if (piece.kind === 'mixer') {
    // The running mix, for the session: no room holds it.
    for (const [key, at] of Object.entries(value as Partial<MixerValues>)) modules.setMixerParam(key as keyof MixerValues, at);
    return true;
  }
  if (piece.kind === 'switches') {
    const content = value as SwitchesContent;
    // The room refuses the player, not a Channel: one that landed is the step taken, and only then the mix follows.
    const slots = piece.slots.map(({ dimension, slot }) => modules.editSlot(dimension, slot, { values: { [piece.key]: content.slots[`${dimension}|${slot}`] } }));
    if (slots.length && !slots.some(Boolean)) return false;
    for (const [key, at] of Object.entries(content.mixer)) modules.setMixerParam(key as keyof MixerValues, at);
    return true;
  }
  if (piece.kind === 'lanes') {
    const lanes = value as Record<string, AutomationLane | null>;
    // The room refuses the player, not a lane: a lane that landed is the step taken.
    return piece.addresses.map((address) => modules.setAutomationLane(piece.dimension, address, cloneJson(lanes[address] ?? null))).some(Boolean);
  }
  const content = value as SlotContent;
  const edit: SlotEdit = { values: { ...content.values } };
  if (piece.pattern) edit.pattern = cloneJson(content.pattern ?? null);
  return modules.editSlot(piece.dimension, piece.slot, edit);
}

/** Is the piece still there to put back (a module removed since is not)? */
const there = (voice: HistoryVoice, piece: PlayPiece): boolean => {
  const has = (dimension: string, slot: string) => !!voice.modules.getChains()[dimension]?.some((s) => s.slotId === slot);
  if (piece.kind === 'group') return piece.pieces.every((one) => there(voice, one));
  if (piece.kind === 'slot') return has(piece.dimension, piece.slot);
  // Switches set together come back together: a Channel gone since drops the step.
  return piece.kind !== 'switches' || piece.slots.every(({ dimension, slot }) => has(dimension, slot));
};

/**
 * Does the piece stand as the step left it? A loop by its range: its on / off is the loop button's, a
 * performance, and switching it changes no step.
 */
const unchanged = (piece: PlayPiece, now: PieceValue, after: PieceValue): boolean => {
  if (piece.kind === 'group') return piece.pieces.every((one, i) => unchanged(one, (now as PieceValue[])[i], (after as PieceValue[])[i]));
  if (piece.kind === 'loop') return same((now as LoopContent).range, (after as LoopContent).range);
  // Clips by their places: a launch since (what plays) is a performance, no change to the step.
  if (piece.kind === 'clips') {
    const [a, b] = [now as ClipsContent, after as ClipsContent];
    return piece.dimensions.every((dimension) => same(a[dimension]?.clips, b[dimension]?.clips));
  }
  return same(now, after);
};

/** A voice's play history; the voice is read when a step is taken, so a rebuilt voice is the one it acts on. */
export function createPlayHistory(voiceOf: () => HistoryVoice | null): PlayHistory {
  const held = new Map<string, PieceValue>();
  const listeners = new Set<(state: PlayHistoryState) => void>();
  // The step the history snapshots next: the one an edit recorded, or the way back from an undo / redo.
  let next: Step | null = null;
  // How the last undo / redo went: taken, refused by the room (it stays), or gone (dropped).
  let outcome: 'taken' | 'refused' | 'gone' = 'taken';

  const history = createHistory<Step>({
    snapshot: () => next!,
    restore: (step) => {
      const voice = voiceOf();
      // Gone: its module is no longer there, or the piece was changed since (by another player, or by
      // an edit this history never saw). Putting it back would take back what it does not own.
      if (!voice || !there(voice, step.piece) || !unchanged(step.piece, read(voice, step.piece), step.after)) outcome = 'gone';
      else outcome = write(voice, step.piece, step.value) ? 'taken' : 'refused';
    },
    maxHistory: MAX_STEPS,
    onChange: (state) => listeners.forEach((listener) => listener(state)),
  });

  const step = (from: Step[], to: Step[], take: () => boolean): boolean => {
    const top = from[from.length - 1];
    const voice = voiceOf();
    if (!top || !voice) return false;
    // A gesture open on the piece the step puts back starts over; one elsewhere (a REC take running
    // meanwhile) keeps what stood before it.
    const pieces = top.piece.kind === 'group' ? top.piece.pieces : [top.piece];
    pieces.forEach((piece) => held.delete(pieceKey(piece)));
    // The way back: what stands now, which the step about to be taken leaves as `top.value`.
    next = { piece: top.piece, value: read(voice, top.piece), after: top.value };
    outcome = 'taken';
    try {
      take();
    } finally {
      next = null;
    }
    if (outcome === 'taken') return true;
    // Nothing moved: no way back. A refused step stays on top; a gone one is dropped.
    to.pop();
    if (outcome === 'refused') from.push(top);
    listeners.forEach((listener) => listener(history.getState()));
    return false;
  };

  // While a group runs, the steps its edits make are gathered, then pushed as one.
  let gathering: Step[] | null = null;
  const push = (step: Step) => {
    next = step;
    try {
      history.push();
    } finally {
      next = null;
    }
  };
  const record = (piece: PlayPiece, before: PieceValue) => {
    const voice = voiceOf();
    const after = voice ? read(voice, piece) : null;
    if (!voice || unchanged(piece, after!, before)) return;
    if (gathering) {
      gathering.push({ piece, value: before, after });
      return;
    }
    next = { piece, value: before, after };
    try {
      history.push();
    } finally {
      next = null;
    }
  };

  return {
    edit(piece, preview, run) {
      const voice = voiceOf();
      if (!voice) return run();
      const key = pieceKey(piece);
      if (preview) {
        const first = !held.has(key);
        if (first) held.set(key, read(voice, piece));
        const done = run();
        // A refused first preview starts no gesture.
        if (!done && first) held.delete(key);
        return done;
      }
      const before = held.has(key) ? held.get(key)! : read(voice, piece);
      held.delete(key);
      const done = run();
      if (done) record(piece, before);
      return done;
    },
    record,
    group(edits) {
      if (gathering) return edits();
      const steps: Step[] = [];
      gathering = steps;
      try {
        return edits();
      } finally {
        gathering = null;
        if (steps.length === 1) push(steps[0]);
        else if (steps.length > 1) {
          push({
            piece: { kind: 'group', pieces: steps.map((s) => s.piece) },
            value: steps.map((s) => s.value),
            after: steps.map((s) => s.after),
          });
        }
      }
    },
    undo: () => step(history.stacks.undo, history.stacks.redo, history.undo),
    redo: () => step(history.stacks.redo, history.stacks.undo, history.redo),
    state: () => history.getState(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear() {
      held.clear();
      history.clear();
    },
  };
}
