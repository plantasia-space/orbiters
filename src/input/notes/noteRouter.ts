/**
 * @file src/input/notes/noteRouter.ts
 * @description The note router: hands every note, from any source (MIDI in, the instrument's
 * surface, a capability call), to the head dimensions that listen for it, and remembers where it
 * went.
 *
 * - **Each head dimension has a MIDI From**, as a track has in a DAW: an input (All Ins, the
 *   Computer Keyboard, one MIDI device by name, or No Input) and a channel (All Channels or 1 … 16).
 *   - Left at All Ins + All Channels, a dimension **follows the focus**: it plays only while it is
 *     its Orbiter's focused dimension, and only in the focused Orbiter for MIDI. That is the
 *     default, and it is what a single keyboard wants.
 *   - Set to anything narrower (a device, a channel), it **always listens** to what matches, focused
 *     or not: channel 1 / 2 / 3 on dimensions I / II / III, a split, two keyboards.
 *   - No Input never plays.
 *   One note may reach several dimensions: that is layering.
 * - **An off goes where its on went,** found by the note's id in the ledger, even if the focus or a
 *   MIDI From has changed since. Nothing is left sounding.
 * - **A source can be released as a whole** (a MIDI device unplugged), and a panic ends every note.
 * - **Hold** (a generator's latch, the Arpeggiator's): where it is on, a key released keeps its note
 *   held, here, so the note stays in the instrument's ledger (its lane stays busy) and in the room's
 *   snapshot (a late joiner hears it). The latched set is every key pressed since the last moment no
 *   key was down: the first key after that releases it (a reset latch). Hold off, a bypass or a
 *   rack without it releases it; the transport's Pause silences it until Play, and Stop clears it.
 *   Only this player's own keys latch: another player's notes arrive already latched, from them.
 *
 * Pure: the focus, the dimensions, their MIDI From and the instruments' note ports come in as
 * `deps`, so the rules are tested without an engine. `notePlayer.ts` wires it to the realm.
 */
import type { NoteEvent } from 'entangled-worlds-orbiters-shared/notes';
import type { NoteExpression, NotesInstrumentUnit } from '../../audio/modules/instrumentHost';
import { beatTick, nextKeyTick, TICKS_PER_BEAT, type KeyStamp } from '../../audio/notes/noteVoices';

/** A note as the router takes it: with its tune, when it has one (semitones away from its key's own pitch). */
/** `beat`: the beat it started on, on the voice's grid, when the sender stamped it (a room's note). */
export type PlayedNote = NoteEvent & { tune?: number; beat?: number };

/** A voice's beat now, how fast it moves, and the audio clock it was read at. */
export interface VoiceBeat {
  beats: number;
  beatsPerSec: number;
  nowSec: number;
}

/** The beat a moment is at on the voice's grid, from a reading: now, or an audio time ahead of it. */
export const beatAt = (reading: VoiceBeat, timeSec = 0): number =>
  reading.beats + Math.max(0, timeSec - reading.nowSec) * reading.beatsPerSec;

/** One Orbiter's head dimension. `voice` is null in single-orbiter, which has one voice. */
export interface NoteDestination {
  voice: string | null;
  dimension: string;
}

// ── MIDI From ───────────────────────────────────────────────────────────────

export const ALL_INS = 'all';
export const COMPUTER_KEYBOARD = 'keyboard';
export const NO_INPUT = 'none';
const DEVICE_PREFIX = 'device:';

/** A dimension's MIDI From. `input` is ALL_INS, COMPUTER_KEYBOARD, NO_INPUT or `deviceInput(name)`. */
export interface NoteInput {
  input: string;
  /** 0 … 15, or null for All Channels. */
  channel: number | null;
}

export const DEFAULT_NOTE_INPUT: Readonly<NoteInput> = Object.freeze({ input: ALL_INS, channel: null });

/** A MIDI device, by the name it reports: names travel between machines, port ids don't. */
export const deviceInput = (name: string) => `${DEVICE_PREFIX}${name}`;
export const deviceNameOf = (input: string) => (input.startsWith(DEVICE_PREFIX) ? input.slice(DEVICE_PREFIX.length) : null);

/** All Ins on All Channels: the dimension follows the focus rather than listening on its own. */
export const followsFocus = (input: NoteInput) => input.input === ALL_INS && input.channel === null;

/** Where a note comes from, which decides who hears it. */
export type NoteOrigin =
  /** A MIDI device, by name, on a channel 0 … 15. */
  | { kind: 'midi'; device: string; channel: number }
  /**
   * An instrument surface's keys (touch, mouse, the computer keyboard), for its own voice. They are
   * the instrument's own keyboard: they always play its focused dimension (unless that is set to No
   * Input), and any other dimension set to the Computer Keyboard.
   */
  | { kind: 'keyboard'; voice?: string | null }
  /** A capability call: a voice and dimension named outright, or the focus. MIDI From doesn't apply. */
  | { kind: 'direct'; voice?: string | null; dimension?: string };

/** The computer keyboard plays on channel 1, as in a DAW. */
const KEYBOARD_CHANNEL = 0;

function accepts(from: NoteInput, origin: NoteOrigin): boolean {
  if (origin.kind === 'direct') return true;
  const device = deviceNameOf(from.input);
  const inputOk =
    from.input === ALL_INS ||
    (from.input === COMPUTER_KEYBOARD && origin.kind === 'keyboard') ||
    (device !== null && origin.kind === 'midi' && origin.device === device);
  if (!inputOk) return false;
  if (from.channel === null) return true;
  return from.channel === (origin.kind === 'midi' ? origin.channel : KEYBOARD_CHANNEL);
}

// ── The router ──────────────────────────────────────────────────────────────

/** What a note port the router plays must have. */
export type NoteTarget = Pick<NotesInstrumentUnit, 'noteOn' | 'noteOff' | 'allNotesOff' | 'setExpression'>;

export interface NoteRouterDeps {
  /** The focused Orbiter and its focused head dimension, or null when nothing can play. */
  focus(): NoteDestination | null;
  /** Every voice that can play (single-orbiter: the one). */
  voices(): (string | null)[];
  /** A voice's head dimensions, in order (I, II, III). */
  headDimensions(voice: string | null): string[];
  /** A voice's own focused head dimension (an unfocused tile's surface plays that one). */
  activeDimension(voice: string | null): string | null;
  /** A dimension's MIDI From. */
  noteInput(destination: NoteDestination): NoteInput;
  /** The note port of the instrument at the head of that dimension, or null (it plays no notes). */
  target(destination: NoteDestination): NoteTarget | null;
  /** Every note port there is: what a panic silences. */
  allTargets(): NoteTarget[];
  /** Audio-context seconds. */
  now(): number;
  /**
   * May a note from `source` sound there? In a room, only on a deck this player holds (a remote
   * player's note was checked by the relay). Absent: everywhere.
   */
  allow?(destination: NoteDestination, source: string): boolean;
  /** Told every note that starts or ends, where it went: what a room sends. */
  onChange?(change: NoteChange): void;
  /** Told every expression played, where it went (a centre too, when a wheel moves elsewhere): what a room sends. */
  onExpression?(change: ExpressionChange): void;
  /** Does a released key stay held there (a generator's Hold is on)? Absent: nowhere. */
  holds?(destination: NoteDestination): boolean;
  /** Is the voice's transport running? Latched notes sound only while it does. Absent: always. */
  running?(voice: string | null): boolean;
  /**
   * A voice's beat now, on its own grid: what a note is stamped with when it starts (Random and
   * Velocity draw from it, and a room sends it). Absent: notes go unstamped.
   */
  beat?(voice: string | null): VoiceBeat | null;
}

/** A note starting or ending, as the router played it. */
export type NoteChange =
  /** `beats`: the beat it started on at each destination, on that voice's grid (absent where unknown). */
  | { type: 'on'; id: string; pitch: number; velocity: number; source: string; destinations: NoteDestination[]; tune?: number; beats: Array<number | undefined> }
  /** `time`: audio-context seconds, ahead of now for an off already scheduled (a note with a known length). */
  | { type: 'off'; id: string; source: string; destinations: NoteDestination[]; time: number };

/** An expression as played: the controller's own readings (bend −1 … 1, the others 0 … 1), and where it went. */
export interface ExpressionChange {
  source: string;
  destinations: NoteDestination[];
  bend?: number;
  mod?: number;
  pressure?: number;
}

/** A sounding note, as the ledger holds it. */
export interface HeldNote {
  id: string;
  pitch: number;
  source: string;
  destinations: NoteDestination[];
  /** When its off is already scheduled (a note with a known length): it sounds until then. */
  endsAt?: number;
  /** Its key is up, and Hold keeps it. */
  latched?: boolean;
  /** Latched while the transport waits: its off has gone, and Play strikes it again. */
  silent?: boolean;
  /** Its velocity, to strike it again. */
  velocity?: number;
  /** Its tune, when it has one. */
  tune?: number;
}

/** Pitch bend −1 … 1 reaches ± this many semitones (the General MIDI default). */
export const BEND_RANGE_SEMITONES = 2;

export interface NoteRouter {
  /** Where a note from this origin would sound (only dimensions whose instrument plays notes). */
  destinations(origin: NoteOrigin): NoteDestination[];
  /** Sound a note. Returns where it went; empty when nothing there plays notes. */
  noteOn(event: PlayedNote, origin: NoteOrigin): NoteDestination[];
  /**
   * End a note by its id, where its on went. A time ahead of now schedules the off and the note
   * stays held until then, so it can still be ended sooner. False when the id isn't sounding.
   */
  noteOff(event: Pick<NoteEvent, 'id'> & { time?: number }): boolean;
  /**
   * Bend (−1 … 1) and/or the mod wheel (0 … 1) for the dimensions this wheel plays now. `source`
   * names the wheel: one per device and channel.
   */
  expression(change: { bend?: number; mod?: number; pressure?: number; source: string }, origin: NoteOrigin): NoteDestination[];
  /**
   * A note module's own expression in one dimension (Axis Notes' mod wheel and pressure, 0 … 1),
   * merged with the wheels there; null puts them back to rest. Worked on every peer from the module's
   * values, so it is never sent to the room.
   */
  moduleExpression(destination: NoteDestination, value: { mod: number; pressure: number } | null): void;
  /** End every note this source holds (a device went away) and centre its wheels (`source:*` too). Returns how many ended. */
  releaseSource(source: string): number;
  /** Silence everything: every note port's notes run their release, bends return to the centre. */
  panic(): void;
  held(): HeldNote[];
  /**
   * The bend and the mod wheel a dimension plays with now (at rest when no wheel moved it). Display
   * only. With no voice, the dimension's wherever it is kept.
   */
  expressionAt(destination: NoteDestination): NoteExpression;
  /** Where Hold is on may have changed (a value, a bypass, a rack): latched notes where it no longer is end. */
  refreshHolds(): void;
  /** A voice's transport played, paused or stopped: its latched notes sound, wait, or end. */
  transport(voice: string | null, state: 'playing' | 'paused' | 'stopped'): void;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** A note's tune as a field to spread: there only when it has one. */
const tuneOf = (tune: number | undefined) => (tune ? { tune } : null);
/** A note's beat as a field to spread: there only when it is known. */
const beatOf = (beat: number | undefined) => (beat === undefined ? null : { beat });
const destinationKey = (d: NoteDestination) => `${d.voice ?? ''}\u0000${d.dimension}`;

export function createNoteRouter(deps: NoteRouterDeps): NoteRouter {
  const ledger = new Map<string, HeldNote>();
  // Bend and modulation are one value per head dimension (not per note), so they're kept per
  // destination and sent whole: the note port's `setExpression` takes both.
  const expressions = new Map<string, { destination: NoteDestination; value: NoteExpression }>();
  // Where each wheel played last, so a dimension it leaves goes back to rest.
  const expressionFor = new Map<string, NoteDestination[]>();

  /** The dimension of `voice` that follows the focus: the focused one, or the voice's own. */
  const followingDimension = (voice: string | null, focus: NoteDestination | null) =>
    focus && voice === focus.voice ? focus.dimension : deps.activeDimension(voice) ?? deps.headDimensions(voice)[0] ?? null;

  const listening = (voice: string | null, origin: NoteOrigin, focus: NoteDestination | null): NoteDestination[] => {
    // A MIDI note reaches the focused Orbiter's focused dimension by the focus; a surface's keys,
    // their own voice's.
    const follows = origin.kind === 'keyboard' || (focus !== null && voice === focus.voice) ? followingDimension(voice, focus) : null;
    return deps.headDimensions(voice).flatMap((dimension) => {
      const destination = { voice, dimension };
      const from = deps.noteInput(destination);
      if (origin.kind === 'keyboard' && dimension === follows) return from.input === NO_INPUT ? [] : [destination];
      if (!accepts(from, origin)) return [];
      if (followsFocus(from) && dimension !== follows) return [];
      return [destination];
    });
  };

  const resolve = (origin: NoteOrigin): NoteDestination[] => {
    const focus = deps.focus();
    let found: NoteDestination[];
    if (origin.kind === 'direct') {
      const voice = origin.voice !== undefined ? origin.voice : focus?.voice ?? null;
      const dimension = origin.dimension ?? followingDimension(voice, focus);
      found = dimension ? [{ voice, dimension }] : [];
    } else if (origin.kind === 'keyboard') {
      const voice = origin.voice !== undefined && origin.voice !== null ? origin.voice : focus?.voice ?? null;
      found = focus || origin.voice ? listening(voice, origin, focus) : [];
    } else {
      found = deps.voices().flatMap((voice) => listening(voice, origin, focus));
    }
    return found.filter((destination) => deps.target(destination) !== null);
  };

  const allowed = (destinations: NoteDestination[], source: string) =>
    (deps.allow ? destinations.filter((destination) => deps.allow!(destination, source)) : destinations);

  // A note whose scheduled off has passed has ended: it leaves the ledger the next time anyone looks.
  const prune = () => {
    const now = deps.now();
    ledger.forEach((held, id) => {
      if (held.endsAt !== undefined && held.endsAt <= now) ledger.delete(id);
    });
  };

  const setExpression = (destination: NoteDestination, next: Partial<NoteExpression>) => {
    const key = destinationKey(destination);
    const current = expressions.get(key)?.value ?? { bend: 0, mod: 0, pressure: 0 };
    const value = { bend: next.bend ?? current.bend, mod: next.mod ?? current.mod, pressure: next.pressure ?? current.pressure ?? 0 };
    expressions.set(key, { destination, value });
    deps.target(destination)?.setExpression(value);
  };

  // A wheel that leaves a dimension (the focus moved, the device went) leaves it at rest.
  const centre = (destination: NoteDestination) => setExpression(destination, { bend: 0, mod: 0, pressure: 0 });

  const sendOff = (held: HeldNote, time: number) => {
    // Resolved again at the off: a rebuilt instrument struck the note again under the same id.
    held.destinations.forEach((destination) => deps.target(destination)?.noteOff({ id: held.id, time }));
    deps.onChange?.({ type: 'off', id: held.id, source: held.source, destinations: held.destinations, time });
  };

  const end = (held: HeldNote, time: number) => {
    ledger.delete(held.id);
    if (!held.silent) sendOff(held, time);
  };

  const strike = (held: HeldNote) => {
    const note = { id: held.id, pitch: held.pitch, velocity: held.velocity ?? 1, time: 0, source: held.source, ...tuneOf(held.tune) };
    const beats = held.destinations.map((destination) => stamp(destination, note.time, note.pitch));
    held.destinations.forEach((destination, i) => deps.target(destination)?.noteOn({ ...note, ...beatOf(beats[i]) }));
    deps.onChange?.({ type: 'on', id: note.id, pitch: note.pitch, velocity: note.velocity, source: note.source, destinations: held.destinations, ...tuneOf(held.tune), beats });
  };

  // Hold keeps keys this player plays (the keyboard, the surface, MIDI): never a capability's note,
  // nor another player's (theirs to latch, arriving already kept).
  const latches = (source: string) => source === 'keyboard' || source.startsWith('midi:');
  const holdsAll = (destinations: NoteDestination[]) => !!deps.holds && destinations.length > 0 && destinations.every((d) => deps.holds!(d));
  const shares = (a: NoteDestination[], b: NoteDestination[]) => a.some((x) => b.some((y) => destinationKey(x) === destinationKey(y)));
  const running = (destinations: NoteDestination[]) => !deps.running || destinations.every((d) => deps.running!(d.voice));
  /** By destination and key, what its last strike was stamped with (`nextKeyTick`). */
  const lastStamps = new Map<string, KeyStamp>();
  /**
   * The beat a note sounding at `time` starts on at a destination: its voice's, on its own grid. A key
   * struck again on the tick it was last struck on there is stamped a tick on, so it still draws afresh;
   * made here, where the stamp is, so the room hears the same one.
   */
  const stamp = (destination: NoteDestination, time: number, pitch: number): number | undefined => {
    const reading = deps.beat?.(destination.voice);
    if (!reading) return undefined;
    const beat = beatAt(reading, time);
    // Struck again: within a tick's time while the transport runs; on the same tick at all while it stands.
    const window = deps.running && !deps.running(destination.voice) ? Infinity : 1 / (TICKS_PER_BEAT * reading.beatsPerSec);
    const tick = beatTick(beat);
    const given = nextKeyTick(lastStamps, `${destinationKey(destination)}\u0000${pitch}`, beat, deps.now(), window);
    return given === tick ? beat : given / TICKS_PER_BEAT;
  };

  return {
    destinations: resolve,

    noteOn(event, origin) {
      prune();
      const destinations = allowed(resolve(origin), event.source);
      if (!destinations.length) return [];
      // The same id struck again: the first one ends before the second sounds.
      const previous = ledger.get(event.id);
      if (previous) end(previous, event.time);
      // A reset latch: the first key down where no key of this player is releases what Hold kept there.
      // A kept key pressed again replaces its kept note, never doubles it.
      if (latches(event.source)) {
        const mine = [...ledger.values()].filter((held) => latches(held.source) && shares(held.destinations, destinations));
        if (mine.length && mine.every((held) => held.latched)) mine.forEach((held) => end(held, event.time));
        else mine.forEach((held) => { if (held.latched && held.pitch === event.pitch && (held.tune ?? 0) === (event.tune ?? 0)) end(held, event.time); });
      }
      const tune = tuneOf(event.tune);
      ledger.set(event.id, { id: event.id, pitch: event.pitch, source: event.source, destinations, velocity: clamp(event.velocity, 0, 1), ...tune });
      const note = { id: event.id, pitch: event.pitch, velocity: clamp(event.velocity, 0, 1), time: event.time, source: event.source, ...tune };
      // A stamp that came with it (a room's note) is its beat everywhere; else each voice's beat as it sounds.
      const beats = destinations.map((destination) => (Number.isFinite(event.beat) ? event.beat : stamp(destination, event.time, event.pitch)));
      destinations.forEach((destination, i) => deps.target(destination)?.noteOn({ ...note, ...beatOf(beats[i]) }));
      deps.onChange?.({ type: 'on', id: note.id, pitch: note.pitch, velocity: note.velocity, source: note.source, destinations, ...tune, beats });
      return destinations;
    },

    noteOff(event) {
      prune();
      const held = ledger.get(event.id);
      if (!held) return false;
      const time = event.time ?? 0;
      if (held.latched) return true;
      // Hold keeps a released key (a live release: a scheduled off is a note's own length).
      if (time <= deps.now() && latches(held.source) && holdsAll(held.destinations)) {
        held.latched = true;
        // While the transport waits it is silent, and Play strikes it.
        if (!running(held.destinations)) {
          held.silent = true;
          sendOff(held, time);
        }
        return true;
      }
      if (time > deps.now()) {
        held.endsAt = time;
        sendOff(held, time);
        return true;
      }
      end(held, time);
      return true;
    },

    moduleExpression(destination, value) {
      setExpression(destination, value ? { mod: clamp(value.mod, 0, 1), pressure: clamp(value.pressure, 0, 1) } : { mod: 0, pressure: 0 });
    },

    expression(change, origin) {
      const destinations = allowed(resolve(origin), change.source);
      const now = new Set(destinations.map(destinationKey));
      // A deck this player no longer holds is its holder's now: the wheel leaving it does not reset it.
      const left = allowed(expressionFor.get(change.source) ?? [], change.source).filter((last) => !now.has(destinationKey(last)));
      left.forEach(centre);
      if (left.length) deps.onExpression?.({ source: change.source, destinations: left, bend: 0, mod: 0, pressure: 0 });
      expressionFor.set(change.source, destinations);
      const next: Partial<NoteExpression> = {};
      if (change.bend !== undefined) next.bend = clamp(change.bend, -1, 1) * BEND_RANGE_SEMITONES;
      if (change.mod !== undefined) next.mod = clamp(change.mod, 0, 1);
      if (change.pressure !== undefined) next.pressure = clamp(change.pressure, 0, 1);
      destinations.forEach((destination) => setExpression(destination, next));
      if (destinations.length) {
        const { bend, mod, pressure } = change;
        deps.onExpression?.({ source: change.source, destinations, ...(bend !== undefined ? { bend } : {}), ...(mod !== undefined ? { mod } : {}), ...(pressure !== undefined ? { pressure } : {}) });
      }
      return destinations;
    },

    releaseSource(source) {
      const now = deps.now();
      prune();
      const mine = [...ledger.values()].filter((held) => held.source === source);
      mine.forEach((held) => end(held, now));
      expressionFor.forEach((destinations, wheel) => {
        if (wheel !== source && !wheel.startsWith(`${source}:`)) return;
        destinations.forEach(centre);
        if (destinations.length) deps.onExpression?.({ source: wheel, destinations, bend: 0, mod: 0, pressure: 0 });
        expressionFor.delete(wheel);
      });
      return mine.length;
    },

    panic() {
      // Everyone hears the notes end, the room too; then every port is silenced, whatever it holds.
      if (deps.onChange) {
        const now = deps.now();
        ledger.forEach((held) => deps.onChange!({ type: 'off', id: held.id, source: held.source, destinations: held.destinations, time: now }));
      }
      ledger.clear();
      expressionFor.clear();
      expressions.forEach(({ destination }) => deps.target(destination)?.setExpression({ bend: 0, mod: 0, pressure: 0 }));
      expressions.clear();
      deps.allTargets().forEach((target) => target.allNotesOff());
    },

    held: () => {
      prune();
      return [...ledger.values()];
    },

    // Without a voice (a lone Orbiter's panel), the dimension's wheel wherever it was stored: a device
    // wheel is kept under the voice it plays.
    expressionAt: (destination) => expressions.get(destinationKey(destination))?.value
      ?? (destination.voice == null ? [...expressions.values()].find((e) => e.destination.dimension === destination.dimension)?.value : undefined)
      ?? { bend: 0, mod: 0 },

    refreshHolds() {
      const now = deps.now();
      ledger.forEach((held) => { if (held.latched && !holdsAll(held.destinations)) end(held, now); });
    },

    transport(voice, state) {
      const now = deps.now();
      ledger.forEach((held) => {
        if (!held.latched || !held.destinations.some((d) => d.voice === voice)) return;
        if (state === 'stopped') end(held, now);
        else if (state === 'paused' && !held.silent) {
          held.silent = true;
          sendOff(held, now);
        } else if (state === 'playing' && held.silent) {
          held.silent = false;
          strike(held);
        }
      });
    },
  };
}
