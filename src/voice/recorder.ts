/**
 * @file src/voice/recorder.ts
 * @description A voice's REC: one switch on the transport, and the modules armed to record. It records
 * musical and control data, never sound: notes into a dimension's playing clip, hits into a Drum
 * Sequencer's beat, the controls a hand moves into their envelopes.
 *
 * An arm only marks a target; nothing records until REC is on and the transport runs. A take is the
 * time REC is on: what it writes goes in held (heard at once, in a room too), and when REC turns off
 * each piece it wrote is committed, so a take is one undo step. Takes add to what is there, at the
 * time played (no snapping). REC and the arms are each player's own: never saved, never sent.
 */
import type { RecArm, RecState, RecWriter } from '../ui/react/engine/engineTypes';
import type { SlotPattern } from '../rack/types';
import { clipPositionAt, queuedClip, type NoteClipSet } from '../rack/clipSet';
import { onNoteChange, ROOM_SOURCE_PREFIX } from '../input/notes/noteChanges';
import type { NoteChange } from '../input/notes/noteRouter';
import { AUDITION_SOURCE } from '../input/surfaceNotes';
import { pickClip } from '../audio/notes/clipLauncher';
import { armKey, heardBeats, writtenVelocity } from './recParts';

export interface RecorderHost {
  /** The voice as the note router addresses it (the lone Orbiter too has its registry id there). */
  voiceId: string | null;
  /** Run a play capability for this voice: `preview` holds, `commit` is the undo step. */
  act(name: string, args: Record<string, unknown>, mode: 'preview' | 'commit'): void;
  /** May this player edit the voice (a room's say)? */
  canEdit(): boolean;
  /** The voice's transport now, in beats; null before an engine. */
  time(): {
    beats: number; beatsPerSec: number; running: boolean; outputLatencySec?: number;
    bar?: { n: number; d: number }; launchGridBars?: number;
  } | null;
  /** Audio-context seconds now (a note's off can be scheduled ahead of it). */
  audioNow(): number | null;
  clips(dimensionId: string): NoteClipSet;
  /** A Drum Sequencer's beats as they run now. */
  pattern(dimensionId: string, slotId: string): SlotPattern | undefined;
  /**
   * A note played into an armed Drum Sequencer: its beats with the hit (its pad keyed to `pitch`, at
   * `heard`, in steps as heard), or null where no pad plays that note.
   */
  drumHit(dimensionId: string, slotId: string, pattern: SlotPattern | undefined, pitch: number, strike: number, heard: number): SlotPattern | null;
  /**
   * A note played into an armed Step Sequencer: the step it lands on (the nearest, at `heard` beats)
   * and the values that turn it on with that note; null when the sequencer is not there.
   */
  stepNote(dimensionId: string, slotId: string, pitch: number, strike: number, heard: number): { s: number; values: Record<string, number> } | null;
  /** That step held `beats` long: the values of its length. */
  stepLength(dimensionId: string, slotId: string, s: number, beats: number): Record<string, number> | null;
  /** A Step Sequencer's step rows as they run now (every step's on, note, octave, length, velocity). */
  stepRows(dimensionId: string, slotId: string): Record<string, number> | null;
  /** Write a module's values on the running voice, held (as a gesture's own previews are), with no step. */
  editValues(dimensionId: string, slotId: string, values: Record<string, number>): void;
  /** The clip a dimension shows to edit: the one REC launches when none plays there. */
  shownPlace(dimensionId: string): number;
  /** Launch with the running voice (no writer): a performance, no undo step. */
  launch(dimensionId: string, set: NoteClipSet): void;
  /** The armed envelopes' dimension while REC is on, else null: the automation take follows it. */
  envelopes(dimensionId: string | null): void;
}

const nowMs = () => performance.now();

/** The shortest note a take writes: a 1/32. */
const MIN_LENGTH = 0.125;

const round = (beats: number) => Math.round(beats * 1000) / 1000;

/**
 * Arms that go together on a dimension: the Piano Roll's notes and envelopes arm as one, as a track's
 * arm does. Each stays an arm of its own underneath, so taking a kind out of here makes it independent.
 */
const LINKED_ARMS: readonly (readonly RecArm['kind'][])[] = [['notes', 'envelopes']];

/** An arm with the ones linked to it on its dimension (a sequencer's arm stands alone). */
function withLinked(arm: RecArm): RecArm[] {
  if (arm.kind === 'drums' || arm.kind === 'steps') return [arm];
  const group = LINKED_ARMS.find((kinds) => kinds.includes(arm.kind));
  if (!group) return [arm];
  return group.map((kind) => (kind === arm.kind ? arm : { kind, dimensionId: arm.dimensionId } as RecArm));
}

export function createRecorder(host: RecorderHost) {
  let state: RecState = { on: false, arms: [], focus: null };
  const listeners = new Set<() => void>();
  // Where takes write: the Studio's rack when it gives a writer, else the running voice (play actions).
  let writer: RecWriter | null = null;
  // The take's name: every write of one take is one gesture (the Studio's one undo step).
  let takes = 0;
  const take = () => `rec-${takes}`;
  const writeClip = (dimensionId: string, place: number, clip: NonNullable<NoteClipSet['clips'][number]>, commit: boolean) => {
    if (writer) writer.clip(dimensionId, place, clip, commit, take());
    else host.act('clip.edit', { dimension: dimensionId, place, clip }, commit ? 'commit' : 'preview');
  };
  const writePattern = (dimensionId: string, slotId: string, pattern: SlotPattern, commit: boolean) => {
    if (writer) writer.pattern(dimensionId, slotId, pattern, commit, take());
    else host.act('slot.edit', { dimension: dimensionId, slot: slotId, edit: { pattern } }, commit ? 'commit' : 'preview');
  };
  const writeValues = (dimensionId: string, slotId: string, values: Record<string, number>, commit: boolean) => {
    if (writer) writer.values(dimensionId, slotId, values, commit, take());
    else host.act('slot.edit', { dimension: dimensionId, slot: slotId, edit: { values } }, commit ? 'commit' : 'preview');
  };
  /** A Drum Sequencer's beats as the take last wrote them (hits come faster than the writes land). */
  const takePatterns = new Map<string, SlotPattern>();
  /** The values a take wrote into each Step Sequencer, by its arm: committed together when it ends. */
  const takeValues = new Map<string, Record<string, number>>();
  /** Notes held into a Step Sequencer: the step each turned on and when it began, as heard. */
  const stepsHeld = new Map<string, { dimensionId: string; slotId: string; s: number; at: number }>();
  const focuses: RecArm[] = [];
  /** What the take wrote, by piece: each one's commit when the take ends. */
  const held = new Map<string, () => void>();
  /** Notes started in the take, by id and dimension: where they started, as heard. */
  const sounding = new Map<string, { dimensionId: string; pitch: number; velocity: number; from: number }>();

  const envelopesOf = (s: RecState) => (s.on ? s.arms.find((arm) => arm.kind === 'envelopes')?.dimensionId ?? null : null);
  const set = (next: Partial<RecState>) => {
    const was = envelopesOf(state);
    state = { ...state, ...next };
    const now = envelopesOf(state);
    if (was !== now) host.envelopes(now);
    listeners.forEach((listener) => listener());
  };
  const armed = (kind: RecArm['kind'], dimensionId: string) => state.arms.some((arm) => arm.kind === kind && arm.dimensionId === dimensionId);

  const heard = heardBeats;

  function writeNote(note: { dimensionId: string; pitch: number; velocity: number; from: number }, to: number): void {
    const set = host.clips(note.dimensionId);
    // The clip playing, or the one waiting for the launch grid (REC launched it; it has not come yet).
    const queued = set.playing === null ? queuedClip(set) : null;
    const place = set.playing ?? queued?.next ?? null;
    const clip = place === null ? null : set.clips[place];
    if (place === null || !clip) return;
    const launched = queued ? { at: queued.at, start: clip.start ?? clip.loopStart } : set.launched;
    // Played before the clip's launch came: it lands where the clip begins.
    const from = Math.max(note.from, launched?.at ?? 0);
    const start = clipPositionAt(clip, launched, Math.max(0, from)).beat;
    // Held across a wrap of the transport's loop, the end comes before the start: the clip's own
    // positions then say how long it was. Let go before the launch came, it keeps the length it had.
    const span = to >= from ? to - from
      : to >= note.from ? to - note.from
        : clip.loopLength > 0 ? (((clipPositionAt(clip, launched, Math.max(0, to)).beat - start) % clip.loopLength) + clip.loopLength) % clip.loopLength : 0;
    const length = Math.min(clip.loopLength || Infinity, Math.max(MIN_LENGTH, span));
    const written = {
      id: `rec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      pitch: note.pitch,
      start: round(start),
      length: round(length),
      velocity: writtenVelocity(note.velocity),
    };
    writeClip(note.dimensionId, place, { ...clip, notes: [...clip.notes, written] }, false);
    held.set(`clip|${note.dimensionId}|${place}`, () => {
      const now = host.clips(note.dimensionId).clips[place];
      if (now) writeClip(note.dimensionId, place, now, true);
    });
  }

  function hear(change: NoteChange): void {
    // Another player records their own; a piano roll's own notes are edits, not playing.
    if (change.source.startsWith(ROOM_SOURCE_PREFIX) || change.source === AUDITION_SOURCE) return;
    if (change.type === 'on') {
      if (!state.on) return;
      const time = host.time();
      if (!time?.running) return;
      change.destinations.forEach((destination, i) => {
        if (destination.voice !== host.voiceId) return;
        const from = heard(change.beats[i] ?? time.beats, time);
        // Into each Drum Sequencer armed there, on the pad keyed to it (a pad struck on its surface is
        // that surface's to write).
        if (!change.id.startsWith('drum-')) {
          for (const arm of state.arms) {
            if (arm.kind !== 'drums' || arm.dimensionId !== destination.dimension) continue;
            const key = armKey(arm);
            const next = host.drumHit(arm.dimensionId, arm.slotId, takePatterns.get(key) ?? host.pattern(arm.dimensionId, arm.slotId), change.pitch, writtenVelocity(change.velocity), from * 4);
            if (next) recordPattern(arm.dimensionId, arm.slotId, next);
          }
        }
        // Into each Step Sequencer armed there: the nearest step, holding the last note played into it.
        for (const arm of state.arms) {
          if (arm.kind !== 'steps' || arm.dimensionId !== destination.dimension) continue;
          const step = host.stepNote(arm.dimensionId, arm.slotId, change.pitch, writtenVelocity(change.velocity), from);
          if (!step) continue;
          recordValues(arm.dimensionId, arm.slotId, step.values);
          stepsHeld.set(`${change.id}|${armKey(arm)}`, { dimensionId: arm.dimensionId, slotId: arm.slotId, s: step.s, at: nowMs() });
        }
        if (armed('notes', destination.dimension)) {
          sounding.set(`${change.id}|${destination.dimension}`, { dimensionId: destination.dimension, pitch: change.pitch, velocity: change.velocity, from });
        }
      });
      return;
    }
    const time = host.time();
    for (const [key, step] of stepsHeld) {
      if (!key.startsWith(`${change.id}|`)) continue;
      stepsHeld.delete(key);
      if (time) endStep(step, time.beatsPerSec, Math.max(0, change.time - (host.audioNow() ?? change.time)));
    }
    for (const destination of change.destinations) {
      const key = `${change.id}|${destination.dimension}`;
      const note = sounding.get(key);
      if (!note) continue;
      sounding.delete(key);
      if (!time) continue;
      const ahead = Math.max(0, change.time - (host.audioNow() ?? change.time));
      writeNote(note, heard(time.beats + ahead * time.beatsPerSec, time));
    }
  }
  const offNotes = onNoteChange(hear);

  function endTake(): void {
    // A note still held as the take ends is written to now.
    const time = host.time();
    if (time) sounding.forEach((note) => writeNote(note, heard(time.beats, time)));
    sounding.clear();
    if (time) stepsHeld.forEach((step) => endStep(step, time.beatsPerSec, 0));
    stepsHeld.clear();
    const commits = [...held.values()];
    held.clear();
    takePatterns.clear();
    takeValues.clear();
    commits.forEach((commit) => commit());
  }

  /**
   * A held step let go: its length, as long as it was held (timed by the clock on the wall, so a loop
   * wrap or a stop meanwhile changes nothing), its off `ahead` seconds from now.
   */
  function endStep(step: { dimensionId: string; slotId: string; s: number; at: number }, beatsPerSec: number, ahead: number): void {
    const beats = (Math.max(0, nowMs() - step.at) / 1000 + ahead) * beatsPerSec;
    const values = host.stepLength(step.dimensionId, step.slotId, step.s, beats);
    if (values) recordValues(step.dimensionId, step.slotId, values);
  }

  /**
   * A take's values into a Step Sequencer: held, and committed as the step rows then run (a hand's edit
   * during the take stays). On the running voice its first write carries all the step rows, so the
   * history holds what stood before them all and the take undoes whole; the rest write what changed.
   */
  function recordValues(dimensionId: string, slotId: string, values: Record<string, number>): void {
    const key = armKey({ kind: 'steps', dimensionId, slotId });
    const first = !takeValues.has(key);
    takeValues.set(key, { ...takeValues.get(key), ...values });
    if (writer || !first) {
      if (writer) writeValues(dimensionId, slotId, values, false);
      else host.editValues(dimensionId, slotId, values);
    } else {
      writeValues(dimensionId, slotId, { ...host.stepRows(dimensionId, slotId), ...values }, false);
    }
    held.set(`values|${key}`, () => {
      const rows = host.stepRows(dimensionId, slotId);
      if (rows) writeValues(dimensionId, slotId, rows, true);
    });
  }

  /** A take's hits into a Drum Sequencer's beats: held, committed as they then run when the take ends. */
  function recordPattern(dimensionId: string, slotId: string, pattern: SlotPattern): void {
    // Outside a take (a pad let go after REC went off) it is an edit of its own.
    if (!state.on) {
      writePattern(dimensionId, slotId, pattern, true);
      return;
    }
    takePatterns.set(armKey({ kind: 'drums', dimensionId, slotId }), pattern);
    writePattern(dimensionId, slotId, pattern, false);
    // Committed as it then runs: a hand's edit of it during the take stays.
    held.set(`slot|${dimensionId}|${slotId}`, () => {
      const now = host.pattern(dimensionId, slotId);
      if (now) writePattern(dimensionId, slotId, now, true);
    });
  }

  /** REC on with the notes armed where no clip plays: the clip shown there launches (on the launch grid). */
  function launchArmed(): void {
    const time = host.time();
    const clock = time ? { running: time.running, beats: time.beats, bar: time.bar, launchGridBars: time.launchGridBars ?? 0 } : null;
    for (const arm of state.arms) {
      if (arm.kind !== 'notes') continue;
      const now = host.clips(arm.dimensionId);
      if (now.playing !== null || queuedClip(now)) continue;
      const next = pickClip(now, host.shownPlace(arm.dimensionId), clock);
      if (next === now) continue;
      if (writer) writer.launch(arm.dimensionId, next, take());
      else host.launch(arm.dimensionId, next);
    }
  }
  /** The take goes with the voice's content (another Orbiter, the voice gone): nothing is committed. */
  function dropTake(): void {
    sounding.clear();
    stepsHeld.clear();
    held.clear();
    takePatterns.clear();
    takeValues.clear();
  }

  return {
    state: (): RecState => state,
    setRec(on: boolean): boolean {
      if (on === state.on) return true;
      if (on && !host.canEdit()) return false;
      if (!on) endTake();
      else takes += 1;
      set({ on });
      if (on) launchArmed();
      return true;
    },
    armRec(arm: RecArm, on: boolean): boolean {
      // An arm takes the ones linked to it on its dimension along (the roll's notes and envelopes).
      const together = withLinked(arm);
      const keys = new Set(together.map(armKey));
      if (together.every((a) => state.arms.some((b) => armKey(b) === armKey(a)) === on)) return true;
      // Envelopes record one dimension at a time: arming them elsewhere disarms these, with their links.
      const moved = on && together.some((a) => a.kind === 'envelopes')
        ? new Set(state.arms.filter((a) => a.kind === 'envelopes' && !keys.has(armKey(a))).flatMap((a) => withLinked(a).map(armKey)))
        : new Set<string>();
      const others = state.arms.filter((a) => !keys.has(armKey(a)) && !moved.has(armKey(a)));
      set({ arms: on ? [...others, ...together] : others });
      if (on && state.on) launchArmed();
      return true;
    },
    focusRec(arm: RecArm): () => void {
      focuses.push(arm);
      set({ focus: arm });
      return () => {
        const at = focuses.indexOf(arm);
        if (at >= 0) focuses.splice(at, 1);
        const focus = focuses[focuses.length - 1] ?? null;
        if (focus !== state.focus) set({ focus });
      };
    },
    recordPattern,
    setWriter(next: RecWriter | null): void {
      writer = next;
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Another Orbiter loads: the take is dropped (it was the last one's), nothing stays armed. */
    reset(): void {
      dropTake();
      if (state.on || state.arms.length) set({ on: false, arms: [] });
    },
    dispose(): void {
      dropTake();
      offNotes();
      listeners.clear();
    },
  };
}
