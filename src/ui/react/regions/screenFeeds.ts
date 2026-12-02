/**
 * @file src/ui/react/regions/screenFeeds.ts
 * @description What a module's screen reads of the running voice, wherever it is drawn (the Studio's
 * panels, play's monitor): the unit's spectrum and readings, an instrument's transport and locks, the
 * track and its grains, and for a MIDI effect the tonality and the notes that reach it. One source, so
 * a screen that moves with the music moves in every place it shows.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SlotPattern } from '../../../rack/types';
import { isStepPatterns } from '../../../rack/stepPatterns';
import { frameStepsUiKey, pickThroughEditor, setStepsUi, stepsUiKey, useStepsUi } from './stepsUi';
import { surfaceStore, useSurfaceShiftWhen } from './surfaceShift';
import { LATENT_GENERATOR_ID, pickSpot, useLatentSpots } from './latentSpots';
import { onLatentReadings } from '../../../audio/models/latentPlayer';
import { getAudioContext } from '../../../audio/audioContextBoot';
import { useEngineDeck, useEngineModules, useEngineVoiceId, useEngineWaveformData } from '../engine/EngineContext';
import type { EngineModuleSlot, EngineModules } from '../engine/engineTypes';
import { NOTE_HELD_MS, NOTE_HISTORY_MS, NOTE_RELEASED_MS, NOTE_SETTLE_MS, useHeadNotes, usePictureFrameMs, useReadings, useSpectrum, useTrackReading, useTransport } from '../engine/useSpectrum';
import { notesRoomSeed } from '../../../audio/notes/notesRoom';
import { noteMonitor, noteRouter } from '../../../input/notes/notePlayer';
import { BEND_RANGE_SEMITONES } from '../../../input/notes/noteRouter';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import { bodyOfDimension } from '../../../audio/mainBus';
import type { InstrumentLocks } from '../../../audio/modules/instrumentHost';
import { isFaustDefinition, isKitManifest, type MessageTap, type ModuleDefinition, type ModuleScreenOptions, type PanelContext, type TrackReading, type TrackView } from '../../../audio/modules/schema';
import { sameTonality, type Tonality } from '../../../sync/tonality';
import { fetchPeaks } from './peaksCache';
import { useLfoBankView } from '../studio/sound/lfoBankPanel';
import { dimensionPlace } from '../../../audio/modules/sections';
import { noteStepOf, routeThrough, velocityOf, type NoteStep } from '../../../audio/notes/keyNames';
import { useClockSources } from './clockSources';
import { findParam } from '../../../audio/modules/schema';
import { slotIsOff } from '../../../audio/modules/power';

/**
 * What reaches each MIDI effect of a chain (`before`), and what leaves it (`after`, its meter), as the
 * MIDI effects before it are set (`values`, by slot; the slot's own when absent). A bypassed one passes
 * notes unchanged, as in the audio; a generator makes notes the main thread doesn't see: null then.
 * Kept by content, so a value elsewhere in the chain leaves the arrays alone.
 */
export function useNoteChains(chain: readonly EngineModuleSlot[], values?: Readonly<Record<string, Record<string, number | string> | undefined>>) {
  const cache = useRef(new Map<string, { key: string; steps: readonly NoteStep[] | null }>());
  return useMemo(() => {
    const before: Record<string, readonly NoteStep[] | null> = {};
    const after: Record<string, readonly NoteStep[] | null> = {};
    const seen = new Set<string>();
    // The same steps until what they hold changes: copied only then.
    const keep = (id: string, key: string, steps: readonly NoteStep[] | null) => {
      seen.add(id);
      const cached = cache.current.get(id);
      if (cached && cached.key === key) return cached.steps;
      const kept = steps && [...steps];
      cache.current.set(id, { key, steps: kept });
      return kept;
    };
    let steps: NoteStep[] | null = [];
    let key = '';
    for (const slot of chain) {
      const definition = MODULE_CATALOG.get(slot.moduleId);
      if (definition?.kind !== 'midi' && definition?.kind !== 'generator') continue;
      const set = values?.[slot.slotId] ?? slot.params ?? {};
      const step = noteStepOf(definition, slot, set);
      if (definition.kind === 'generator') { steps = null; key = 'gen'; continue; }
      before[slot.slotId] = keep(`${slot.slotId}:in`, key, steps);
      if (step !== 'passes') {
        if (steps && step !== 'opaque') steps.push(step);
        else steps = null;
        key += `|${slot.slotId}:${valuesKey(set)}`;
      }
      after[slot.slotId] = keep(`${slot.slotId}:out`, key, steps);
    }
    // A slot gone from the chain leaves nothing behind.
    for (const id of cache.current.keys()) if (!seen.has(id)) cache.current.delete(id);
    return { before, after };
  }, [chain, values]);
}

/** A MIDI effect's values as a key, written once per values object (the voice keeps one per slot state). */
const valuesKeys = new WeakMap<object, string>();
function valuesKey(values: Record<string, number | string>): string {
  let key = valuesKeys.get(values);
  if (key === undefined) valuesKeys.set(values, (key = JSON.stringify(values)));
  return key;
}

/** The deck's tonality, following it: one object until it changes. */
export function useDeckTonality(enabled: boolean): Tonality | undefined {
  const deck = useEngineDeck();
  return useSourceTonality(enabled, deck);
}

/** Only the screen's readings, shared by a Studio voice and a standalone chain. */
export interface ScreenSource {
  modules: Pick<EngineModules, 'getChains' | 'spectrum' | 'readings' | 'track' | 'instrumentLocks' | 'instrumentContext' | 'recentNotes' | 'musicalTime' | 'heldNotes' | 'ringingNotes' | 'hopNotes' | 'subscribeInstruments' | 'latentReading'>;
  deck: { read(): { tonality: Tonality }; subscribe(listener: (reason: string | null) => void): () => void };
  context(): BaseAudioContext | null;
  voice: string | null;
  /** Where the slot's editors keep their view state, when not under `voice` (a module frame's own key). */
  editors?: string;
  wheel(dimension: string): number;
  generatorTime?: (dimension: string | undefined) => ReturnType<typeof readGeneratorTime>;
}

export function useSourceTonality(enabled: boolean, deck: ScreenSource['deck']): Tonality | undefined {
  const [tonality, setTonality] = useState<Tonality | undefined>(() => (enabled ? deck.read().tonality : undefined));
  useEffect(() => {
    if (!enabled) return undefined;
    const take = () => setTonality((was) => {
      const next = deck.read().tonality;
      return was && sameTonality(was, next) ? was : next;
    });
    take();
    return deck.subscribe((reason) => { if (reason === 'tonality') take(); });
  }, [deck, enabled]);
  return enabled ? tonality : undefined;
}

/** A slot's place in its chain: the tap just after it (`ps_notes.lib`), or −1 when it isn't there. */
function placeOf(modules: ScreenSource['modules'], dimensionId: string, slotId: string): number {
  return (modules.getChains()[dimensionId] ?? []).findIndex((slot) => slot.slotId === slotId);
}

/** The tap just before a slot: after the note module before it in the chain, or the entry. */
function placeBefore(modules: ScreenSource['modules'], dimensionId: string, slotId: string): 'in' | number {
  const index = placeOf(modules, dimensionId, slotId);
  return index > 0 ? index - 1 : 'in';
}

const NO_NOTES: readonly { key: number; velocity: number; at: number }[] = Object.freeze([]);

/**
 * What a MIDI effect's screen reads of the voice: the tonality it may follow, the tempo, and the notes that reach
 * it, the newest in `notesIn`, the three before in `history`: the program's tap before it, or without
 * one, the head's notes through the MIDI effects before it, worked out here. For a definition that
 * `readsNotesOut`, the notes it lets out, `notesOut`: the program's tap after it. Nothing for any other module.
 */
function useNotesContext(source: ScreenSource, midi: boolean, dimensionId: string | undefined, slotId: string, notesBefore: readonly NoteStep[] | null | undefined, released = false, readsOut = false): PanelContext | null {
  const { modules, context: readContext } = source;
  const tonality = useSourceTonality(midi, source.deck);
  // Whether the last read came from a tap: those notes are already the ones that reach it.
  const tapped = useRef(false);
  // Lives while notes reach it, not per set of steps: an axis moving an effect before it keeps the timer.
  // After a generator the main thread can't work them out, but the tap before it still reports them.
  const tapBefore = !!dimensionId && placeBefore(modules, dimensionId, slotId) !== 'in';
  const reached = !!notesBefore || tapBefore;
  const read = useMemo(
    () => (midi && dimensionId && reached ? () => {
      const hop = modules.hopNotes(dimensionId, placeBefore(modules, dimensionId, slotId));
      tapped.current = !!hop;
      return hop ? hop.recent : modules.recentNotes(dimensionId);
    } : null),
    [midi, dimensionId, slotId, reached, modules],
  );
  const head = useHeadNotes(read, released);
  // The tap after it: what it let out, for a screen that compares a note in with the same note out.
  const readOut = useMemo(
    () => (midi && readsOut && dimensionId ? () => modules.hopNotes(dimensionId, placeOf(modules, dimensionId, slotId))?.recent ?? NO_NOTES : null),
    [midi, readsOut, dimensionId, slotId, modules],
  );
  const letOut = useHeadNotes(readOut);
  return useMemo(() => {
    if (!midi) return null;
    const context: PanelContext = { tonality };
    // Without a tap and after a generator, nothing it could show is known.
    const known = tapped.current || !!notesBefore;
    const passed = (known ? head ?? [] : []).flatMap(({ key, velocity, ms, rel }) => {
      const note = { key, vel: velocityOf(velocity) };
      const out = tapped.current ? note : routeThrough(notesBefore ?? [], context, note);
      return out === null ? [] : [{ k: out.key, v: out.vel ?? note.vel, ms, rel }];
    });
    const newest = passed[passed.length - 1];
    const age = (ms: number) => Math.min(1, ms / NOTE_SETTLE_MS);
    // The notes it let out still settling (a chord), the newest last.
    const settling = (notes: readonly { key: number; velocity: number; ms: number }[]) => notes
      .filter((note, i) => i === notes.length - 1 || note.ms < NOTE_SETTLE_MS)
      .map(({ key, velocity, ms }) => ({ k: key, v: velocityOf(velocity), age: age(ms), t: ms / 1000 }));
    // The tempo the unit plays at (a synced echo's delay), read with the notes.
    const time = modules.musicalTime();
    return {
      tonality,
      tempo: time ? time.beatsPerSec * 60 : null,
      sampleRate: readContext()?.sampleRate ?? 48000,
      // Every note still settling (a chord), the newest last; for a screen that draws notes past
      // their key-up, also those held and those let go a moment ago.
      notesIn: passed.filter((note) => note === newest || note.ms < NOTE_SETTLE_MS
        || (released && (note.rel === undefined ? note.ms < NOTE_HELD_MS : note.rel < NOTE_RELEASED_MS)))
        .map(({ k, v, ms, rel }) => (rel === undefined ? { k, v, age: age(ms), t: ms / 1000 } : { k, v, age: age(ms), t: ms / 1000, rel: rel / 1000 })),
      ...(letOut?.length ? { notesOut: settling(letOut) } : {}),
      history: passed.slice(0, -1).reverse().map(({ k, ms }, i) => ({ k, ago: i + 1, fade: Math.max(0, 1 - ms / NOTE_HISTORY_MS) })),
    };
  }, [midi, tonality, head, letOut, notesBefore, modules, released, readContext]);
}

/** A message younger than this is drawn with its age moving every tenth of a second; older, every second, ms. */
const MESSAGE_FRESH_MS = 12000;
const MESSAGE_AGE_FAST_MS = 100;
const MESSAGE_AGE_SLOW_MS = 1000;

/**
 * What a MIDI Monitor's screen reads besides the notes: every message at its place (`events`: the
 * notes from the tap before it, each with the source of the head message that started it or the
 * module that made it, and the controllers, bend and pressure that came in), and the bend and mod
 * wheel the dimension plays with. It keeps the record running only while a Monitor's screen is
 * mounted, wakes on a message, and ticks only to move ages, once something has arrived. While
 * `frozen` it hands the screen what it showed when Freeze went on (notes included): nothing moves.
 */
export function useMessagesContext(source: ScreenSource, enabled: boolean, dimensionId: string | undefined, slotId: string, notes: PanelContext | null, frozen: boolean): PanelContext | null {
  const monitor = noteMonitor();
  const [tick, setTick] = useState(0);
  const kept = useRef<PanelContext | null>(null);
  // When these notes were read: their ages are theirs at that moment and keep growing from it, so a
  // quiet head (which stops re-reading) never leaves a note younger than the controller after it.
  const stamped = useRef<{ notes: PanelContext | null; at: number }>({ notes: null, at: 0 });
  if (stamped.current.notes !== notes) stamped.current = { notes, at: performance.now() };
  useEffect(() => (enabled ? monitor.attach() : undefined), [enabled, monitor]);
  useEffect(() => {
    if (!enabled || frozen) return undefined;
    const wake = () => setTick((n) => n + 1);
    const unsubscribe = monitor.subscribe(wake);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const age = () => {
      const newest = monitor.recent()[0];
      if (monitor.seen()) wake();
      const fresh = !!newest && performance.now() - newest.at < MESSAGE_FRESH_MS;
      timer = setTimeout(age, fresh ? MESSAGE_AGE_FAST_MS : MESSAGE_AGE_SLOW_MS);
    };
    age();
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, frozen, monitor]);
  const live = useMemo<PanelContext | null>(() => {
    if (!enabled) return null;
    const now = performance.now();
    const read = stamped.current.at;
    // A note no message of the head started was made upstream: name the nearest note module before this
    // one that is on, or the piano roll's clip when there is none.
    const chain = dimensionId ? source.modules.getChains()[dimensionId] ?? [] : [];
    const at = chain.findIndex((slot) => slot.slotId === slotId);
    let maker: MessageTap['src'];
    if (at >= 0) {
      maker = { kind: 'clip' };
      for (let i = at - 1; i >= 0; i -= 1) {
        const slot = chain[i];
        const def = MODULE_CATALOG.get(slot.moduleId);
        if (!def || (def.kind !== 'generator' && def.kind !== 'midi') || def.readsMessages || slotIsOff(slot)) continue;
        maker = { kind: 'module', name: def.manifest.type };
        break;
      }
    }
    const grown = (seconds: number) => seconds + (now - read) / 1000;
    const fromNotes = (notes?.notesIn ?? []).flatMap((n): MessageTap[] => {
      const src = monitor.sourceOf(n.k, read - n.t * 1000) ?? maker;
      return [
        { age: grown(n.t), kind: 'on', k: n.k, v: n.v, ...(src && { src }) },
        ...(n.rel === undefined ? [] : [{ age: grown(n.rel), kind: 'off' as const, k: n.k, ...(src && { src }) }]),
      ];
    });
    const fromInput = monitor.recent().flatMap((m): MessageTap[] => (m.kind === 'on' || m.kind === 'off' ? []
      : [{ age: (now - m.at) / 1000, kind: m.kind, ...(m.k !== undefined && { k: m.k }), ...(m.cc !== undefined && { cc: m.cc }), ...(m.value !== undefined && { value: m.value }), ...(m.ch !== undefined && { ch: m.ch }), ...(m.src && { src: m.src }) }]));
    const events = [...fromNotes, ...fromInput].sort((a, b) => a.age - b.age);
    const { bend, mod } = noteRouter().expressionAt({ voice: source.voice, dimension: dimensionId ?? '' });
    // Nothing arrived yet: no `events`, so the screen shows its example rather than silence.
    const arrived = fromNotes.length > 0 || monitor.seen();
    return { ...(arrived && { events }), expression: { bend: Math.max(-1, Math.min(1, bend / BEND_RANGE_SEMITONES)), mod, sustain: (monitor.controller(64) ?? 0) >= 64 }, ...(notes?.notesIn && { notesIn: notes.notesIn.map((n) => ({ ...n, t: grown(n.t), ...(n.rel !== undefined && { rel: grown(n.rel) }) })) }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick` re-reads the record
  }, [enabled, notes, monitor, source, slotId, dimensionId, tick]);
  if (!frozen) kept.current = null;
  else if (!kept.current) kept.current = live;
  return frozen ? kept.current : live;
}

/**
 * What a generator's screen reads of the voice: the tonality it may follow, the beat its steps run on
 * and the room's seed, so the step it lights is the one its unit plays. Nothing for any other module.
 */
function useGeneratorContext(source: ScreenSource, generator: boolean, dimensionId: string | undefined, slotId: string, content?: SlotPattern): PanelContext | null {
  const { modules, voice } = source;
  // A step sequencer's screen follows its surface: the mode it shows, its patterns, and Shift.
  const uiKey = source.editors ? frameStepsUiKey(source.editors, dimensionId, slotId) : stepsUiKey(voice, dimensionId, slotId);
  const ui = useStepsUi(uiKey);
  const shift = useSurfaceShiftWhen(generator && ui.view === 'patterns');
  const patterns = isStepPatterns(content) ? content : null;
  const tonality = useSourceTonality(generator, source.deck);
  const read = useMemo(() => (generator ? () => source.generatorTime ? source.generatorTime(dimensionId) : readGeneratorTime(modules, dimensionId, voice, slotId) : null), [generator, modules, dimensionId, voice, source, slotId]);
  const reading = useTransport(read);
  // The tap brings the transport as it reads now: the editor that hears it may have no clock of its own.
  const onPick = useCallback((n: number) => pickThroughEditor(uiKey, n, read?.() ?? null), [uiKey, read]);
  const onView = useCallback((view: 'notes' | 'patterns') => setStepsUi(uiKey, { view }), [uiKey]);
  // Its place in the chain, as the composer numbers it.
  const chain = dimensionId ? modules.getChains()[dimensionId] ?? [] : [];
  const at = chain.findIndex((s) => s.slotId === slotId);
  const slot = Math.max(0, at);
  // A Latent Generator's Spots: its screen's corner tiles, the same as its surface's strip.
  const latent = generator && at >= 0 && chain[at].moduleId === LATENT_GENERATOR_ID;
  const spotsState = useLatentSpots(uiKey);
  // The loop its player decoded, re-read as it changes.
  const readLatent = useCallback(() => (latent && dimensionId ? modules.latentReading(dimensionId) : null), [latent, modules, dimensionId]);
  const latentReading = useSyncExternalStore(onLatentReadings, readLatent);
  const spots = useMemo(() => (latent ? {
    at: spotsState.spots, onPick: (i: number, here: { x: number; y: number; z: number }) => pickSpot(uiKey, i, here, surfaceStore()),
  } : null), [latent, spotsState, uiKey]);
  return useMemo(() => {
    if (!generator) return null;
    const { lowestHeld = null, held = [], ...transport } = reading ?? {};
    return {
      tonality, ...(reading ? { transport: transport as NonNullable<PanelContext['transport']> } : {}), room: notesRoomSeed(), slot, lowestHeld, held,
      patterns: { view: ui.view, content: patterns, shift, onPick, store: surfaceStore, onView },
      ...(spots ? { spots } : {}),
      ...(latentReading ? { latent: latentReading } : {}),
    };
  }, [generator, tonality, reading, slot, ui.view, patterns, shift, onPick, onView, spots, latentReading]);
}

/**
 * The beat and the held notes (the lowest key, which Hold keeps), as a generator's screen and surface
 * read them. `voice`: the Orbiter the panel belongs to, so another Orbiter's dimension of the same
 * name never shows here.
 */
export function readGeneratorTime(modules: Pick<ReturnType<typeof useEngineModules>, 'musicalTime' | 'heldNotes' | 'clockReading'>, dimensionId: string | undefined, voice?: string | null, slotId?: string) {
  const time = modules.musicalTime();
  if (!time) return null;
  const notes = dimensionId ? modules.heldNotes(dimensionId) : [];
  const ours = (d: { voice: string | null; dimension: string }) => d.dimension === dimensionId && (voice == null || d.voice === voice);
  const kept = dimensionId ? noteRouter().held().filter((note) => note.latched && note.destinations.some(ours)) : [];
  const latched = new Set(kept.map((note) => note.id));
  const held = notes.map((note) => ({ key: note.key, vel: note.vel, latched: latched.has(note.id) }));
  // Kept while the transport waits: their offs reached the unit, but Play strikes them, so they show
  // (once: not while the unit still has the note, its off on its way).
  const inUnit = new Set(notes.map((note) => note.id));
  kept.forEach((note) => { if (note.silent && !inUnit.has(note.id)) held.push({ key: note.pitch, vel: (note.velocity ?? 1) * 127, latched: true }); });
  // Clocked by another dimension, the step is the unit's last hit, not the beat's.
  const clock = slotId && dimensionId ? modules.clockReading?.(dimensionId, slotId) ?? null : null;
  return { beats: time.beats, running: time.running, bar: time.bar, launchGridBars: time.launchGridBars ?? 0, lowestHeld: held.length ? Math.min(...held.map((note) => note.key)) : null, held, clock };
}

/** How long after its release a note stops being followed: the longest release, and some. */
const NOTE_FOLLOW_MS = 11000;
/** The most notes followed at once, the newest kept: twice the most voices an instrument has. */
const NOTE_FOLLOW_MAX = 32;

/**
 * What a notes instrument's screen and envelopes read of the voice: its newest note (how long ago it
 * began, and when it was let go), every note still sounding with it, and the mod wheel's position. Read on the probes' timer while a
 * note is followed; idle, nothing changes.
 */
function useInstrumentNotes(source: ScreenSource, notesInstrument: boolean, dimensionId: string | undefined, slotId: string, kit = false): PanelContext | null {
  const { modules, voice, wheel: readWheel } = source;
  const [state, setState] = useState<PanelContext | null>(null);
  const frameMs = usePictureFrameMs();
  // The notes followed, by start and key, kept across a new frame rate (only the timer restarts).
  const followedRef = useRef(new Map<string, { at: number; key: number; vel: number; off: number | null; told: { off?: number } }>());
  // A different instrument (or none): a fresh follow, and nothing shown until it reads.
  useEffect(() => {
    followedRef.current = new Map();
    return () => setState(null);
  }, [notesInstrument, dimensionId, slotId, voice]);
  useEffect(() => {
    if (!notesInstrument || !dimensionId) return undefined;
    // The notes followed, by start and key (a chord's notes share a start): every note reported here
    // (the keys' and MIDI's, the clip's and the Drum Sequencer's played back by the worklet, or a tap's),
    // each with the release it reports, so a strike shorter than a read still shows. A note with no
    // release reported holds while its key sounds. A note stays followed after newer ones push it off
    // the head's short recent list, while it sounds or its release runs.
    const followed = followedRef.current;
    const timer = setInterval(() => {
      const now = typeof performance === 'undefined' ? Date.now() : performance.now();
      // What reaches the instrument: the tap before it (an arpeggio, not the keys that started it), or
      // without one, the head's own notes. A kit's strikes are one-frame gates there: its own unit
      // reports each strike and how long it rings.
      const hop = kit ? null : modules.hopNotes(dimensionId, placeBefore(modules, dimensionId, slotId));
      const recent = (hop ? hop.recent : modules.recentNotes(dimensionId)).filter(({ at }) => at <= now);
      const sounding = new Set((hop ? hop.sounding : kit ? modules.ringingNotes(dimensionId) : modules.heldNotes(dimensionId)).map((h) => h.key));
      const id = (at: number, key: number) => `${at}:${key}`;
      // Every note reported here is followed from its start, with the release it reports: a note
      // shorter than a read (a drum hit, a sixteenth in the piano roll) shows as well as a held key.
      recent.forEach((note) => {
        if (followed.has(id(note.at, note.key))) return;
        if (note.off !== undefined && now - note.off >= NOTE_FOLLOW_MS) return;
        followed.set(id(note.at, note.key), { at: note.at, key: note.key, vel: note.velocity, off: note.off ?? null, told: note });
      });
      // A key struck again holds only its latest strike.
      const latest = new Map<number, number>();
      followed.forEach((v) => latest.set(v.key, Math.max(latest.get(v.key) ?? -Infinity, v.at)));
      followed.forEach((v, k) => {
        // Its own release once reported; without one, it holds while its key sounds and it is its key's latest.
        if (v.told.off !== undefined) v.off = v.told.off;
        else if (sounding.has(v.key) && latest.get(v.key) === v.at) v.off = null;
        else if (v.off === null) v.off = now;
        if (v.off !== null && now - v.off >= NOTE_FOLLOW_MS) followed.delete(k);
      });
      // A dense beat keeps only its newest notes: an instrument sounds at most 16.
      if (followed.size > NOTE_FOLLOW_MAX) [...followed.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, followed.size - NOTE_FOLLOW_MAX).forEach(([k]) => followed.delete(k));
      const voices = [...followed.values()].sort((a, b) => a.at - b.at)
        .map((v) => ({ t: (now - v.at) / 1000, off: v.off === null ? null : (v.off - v.at) / 1000, key: v.key, vel: v.vel }));
      const newestRecent = recent[recent.length - 1];
      const newestFollowed = !!newestRecent && followed.has(id(newestRecent.at, newestRecent.key));
      const wheel = readWheel(dimensionId);
      setState((was) => {
        if (!voices.length) return was && !was.note && !was.voices && was.wheel === wheel ? was : { note: null, wheel };
        return { note: newestFollowed ? voices[voices.length - 1] : null, voices, wheel };
      });
    }, frameMs);
    return () => clearInterval(timer);
  }, [notesInstrument, dimensionId, slotId, modules, voice, frameMs, kit, readWheel]);
  return notesInstrument ? state : null;
}

type InstrumentState = { locks?: InstrumentLocks; context?: PanelContext };
const NO_INSTRUMENT: InstrumentState = Object.freeze({});

/**
 * What a running instrument's screen shows but doesn't own: what its backend can't play (its locks)
 * and the voice's transport (its context). Re-read on every transport change (a lock, a tempo, the
 * follow state), whenever `stamp` changes (the slot was rebuilt) and on `refresh`. Nothing for an effect.
 */
function useInstrumentState(source: ScreenSource, instrument: boolean, dimensionId: string | undefined, slotId: string, stamp: unknown): { state: InstrumentState; refresh: () => void } {
  const { modules, deck } = source;
  const live = instrument && !!dimensionId;
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const bump = () => setVersion((v) => v + 1);
    // The transport says when a lock, the tempo or the follow state changed; the engine when the backend did.
    const offDeck = deck.subscribe(bump);
    const offSource = modules.subscribeInstruments(bump);
    return () => {
      offDeck();
      offSource();
    };
    // stamp: a new engine (a play) is subscribed to afresh.
  }, [deck, modules, live, stamp]);
  const state = useMemo(
    () => (live ? { locks: modules.instrumentLocks(dimensionId!, slotId), context: modules.instrumentContext() } : NO_INSTRUMENT),
    // version and stamp say when to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live, modules, dimensionId, slotId, version, stamp],
  );
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { state, refresh };
}

/**
 * The voice's track as levels across it, for a screen that draws the track: the timeline's own
 * peaks, fetched once per track and shared with it. Follows the track's waveform url, read on each
 * render (a new track re-renders the screen through its readings and transport).
 */
function useTrackWave(enabled: boolean): readonly number[] | null {
  const waveform = useEngineWaveformData();
  const url = enabled ? waveform.getWaveformUrl() : null;
  const [wave, setWave] = useState<{ url: string; peaks: readonly number[] | null } | null>(null);
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    fetchPeaks(url).then((peaks) => { if (live) setWave({ url, peaks }); }, () => undefined);
    return () => { live = false; };
  }, [url]);
  // Only the current track's peaks: another track's never show under this one's playhead.
  return url && wave?.url === url ? wave.peaks : null;
}

/**
 * The tempo and the meter, for a module that reads them (`readsTempo`: a synced chorus's rate). Read
 * when the transport says something changed, and kept while neither does: the tempo in hundredths of
 * a BPM, so a followed track's drifting ratio never redraws the panel. Null for every other module.
 */
function useTempoContext(source: ScreenSource, reads: boolean): Pick<PanelContext, 'tempo' | 'meter'> | null {
  const { modules, deck } = source;
  const [time, setTime] = useState<Pick<PanelContext, 'tempo' | 'meter'> | null>(null);
  useEffect(() => {
    if (!reads) return undefined;
    const read = () => {
      const now = modules.musicalTime();
      const tempo = now ? Math.round(now.tempoBpm * 100) / 100 : null;
      const meter = now ? { n: now.bar.n, d: now.bar.d } : undefined;
      setTime((last) => (last && last.tempo === tempo && last.meter?.n === meter?.n && last.meter?.d === meter?.d
        ? last
        : { tempo, ...(meter ? { meter } : {}) }));
    };
    read();
    const off = deck.subscribe(read);
    return () => {
      off();
      setTime(null);
    };
  }, [reads, deck, modules]);
  return reads ? time : null;
}

/** A host instrument: it has transport, locks and an unlock. */
export const isInstrument = (definition: ModuleDefinition | null | undefined): boolean => !!definition && 'host' in definition && !!definition.host;

export interface ScreenFeeds {
  spectrum: number[] | null;
  readings: Record<string, number> | null;
  /** The transport, and for a MIDI effect the tonality and its notes: the screen's `context`. */
  context?: PanelContext;
  /**
   * The same without what moves on every read (a generator's beat and held keys, a notes
   * instrument's newest note and wheel): the controls' context, so a playing note redraws the screen
   * and the envelopes' dot (`note`), never the knobs.
   */
  panelContext?: PanelContext;
  /** A notes instrument's newest note, while it sounds. */
  note?: PanelContext['note'];
  locks?: InstrumentLocks;
  /** Re-read the instrument's state now (after an unlock). */
  refresh: () => void;
  /** For a definition with `track`: the track's peaks and what the unit reads of it. */
  wave: readonly number[] | null;
  trackReading: TrackReading | null;
}

/**
 * Everything a slot's screen reads of the running voice. The spectrum, readings and track probes
 * read the edit runtime's units (nothing in play, where the voice runs composed); the notes come from
 * the head in both. The probes run while `playing`; the track
 * is read while the screen is up, paused too (the playhead). `notesBefore` is what `useNoteChains`
 * gives the slot.
 */
export function useScreenFeeds(
  definition: ModuleDefinition | null | undefined,
  dimensionId: string | undefined,
  slot: EngineModuleSlot,
  playing: boolean,
  notesBefore: readonly NoteStep[] | null | undefined,
): ScreenFeeds {
  const modules = useEngineModules();
  const deck = useEngineDeck();
  const voice = useEngineVoiceId();
  const wave = useTrackWave(!!definition?.track);
  const wheel = useCallback((dimension: string) => noteRouter().expressionAt({ voice, dimension }).mod, [voice]);
  const source = useMemo<ScreenSource>(() => ({ modules, deck, voice, context: getAudioContext, wheel }), [modules, deck, voice, wheel]);
  const feeds = useSourceScreenFeeds(source, definition, dimensionId, slot, playing, notesBefore, wave);
  // A module on the Orbiter's LFO bank reads the bank wherever it is drawn (its `bank:` controls, its
  // screen's LFO): the Studio's chain and the play surfaces alike.
  // Its place is the slot's dimension: an LFO input of a dimension that doesn't exist reads that place's.
  const lfoBank = useLfoBankView(definition?.manifest, slot.params, dimensionPlace(dimensionId));
  // A generator whose Rate can follow another dimension reads the dimensions that can lead.
  const clockable = !!definition && !!findParam(definition.manifest, 'clock');
  const clockSources = useClockSources(clockable ? dimensionId : null);
  return useMemo(() => {
    if (!lfoBank && !clockable) return feeds;
    const extra = { ...(lfoBank ? { lfoBank } : {}), ...(clockable ? { clockSources } : {}) };
    const panelContext = { ...feeds.panelContext, ...extra };
    const context = feeds.context === feeds.panelContext ? panelContext : { ...feeds.context, ...extra };
    return { ...feeds, context, panelContext };
  }, [feeds, lfoBank, clockable, clockSources]);
}

export function useSourceScreenFeeds(
  source: ScreenSource,
  definition: ModuleDefinition | null | undefined,
  dimensionId: string | undefined,
  slot: EngineModuleSlot,
  playing: boolean,
  notesBefore: readonly NoteStep[] | null | undefined,
  wave: readonly number[] | null = null,
): ScreenFeeds {
  const { modules } = source;
  const { slotId } = slot;
  const frequencies = definition?.spectrumFrequencies;
  const openSpectrum = useMemo(
    () => (dimensionId && frequencies ? () => modules.spectrum(dimensionId, slotId, frequencies) : null),
    [modules, dimensionId, slotId, frequencies],
  );
  const spectrum = useSpectrum(openSpectrum, playing);
  const labels = definition && isFaustDefinition(definition) ? definition.readings : undefined;
  const openReadings = useMemo(
    () => (dimensionId && labels ? () => modules.readings(dimensionId, slotId, labels) : null),
    [modules, dimensionId, slotId, labels],
  );
  const readings = useReadings(openReadings, playing);
  const drawsTrack = !!definition?.track;
  const openTrack = useMemo(
    () => (dimensionId && drawsTrack ? () => modules.track(dimensionId, slotId) : null),
    [modules, dimensionId, slotId, drawsTrack],
  );
  const trackReading = useTrackReading(openTrack, true);
  const instrument = useInstrumentState(source, isInstrument(definition), dimensionId, slotId, `${slot.moduleId}:${playing}`);
  const notes = useNotesContext(source, definition?.kind === 'midi', dimensionId, slotId, notesBefore, !!definition?.notesReleased, !!definition && 'readsNotesOut' in definition && !!definition.readsNotesOut);
  const messages = useMessagesContext(source, !!definition && 'readsMessages' in definition && !!definition.readsMessages, dimensionId, slotId, notes, slot.params?.freeze === 'on');
  const steps = useGeneratorContext(source, definition?.kind === 'generator', dimensionId, slotId, slot.pattern);
  const played = useInstrumentNotes(source, definition?.kind === 'instrument' && definition.manifest.plays === 'notes', dimensionId, slotId, !!definition && isKitManifest(definition.manifest));
  const { locks, context: instrumentContext } = instrument.state;
  // The body the slot sits on, from its dimension (`moon:I`, or one of the World's): a screen can say
  // what changes there (a One Reverb turns wet only on a Moon).
  const body = dimensionId ? bodyOfDimension(dimensionId) : undefined;
  const time = useTempoContext(source, !isInstrument(definition) && !!definition && 'readsTempo' in definition && !!definition.readsTempo);
  const context = useMemo<PanelContext | undefined>(
    () => {
      const placed: PanelContext | undefined = body ? { ...instrumentContext, body } : instrumentContext;
      return time ? { ...placed, ...time } : placed;
    },
    [instrumentContext, body, time],
  );
  const merged = useMemo(() => (notes || messages || steps || played ? { ...context, ...notes, ...messages, ...steps, ...played } : context), [context, notes, messages, steps, played]);
  // A generator's steady part: its tonality, the room and its place, not the beat it reads; a Latent
  // Generator's reading too (it changes with a decode, never with the beat: its Length reads its window).
  const { tonality, room, slot: place, latent } = steps ?? {};
  // Of the reading, the panel reads only its window (Length's words): a decode moves nothing else there.
  const window = latent?.steps;
  const hasLatent = !!latent;
  const panelContext = useMemo(
    () => (notes || steps ? { ...context, ...notes, ...(steps && { tonality, room, slot: place, ...(hasLatent ? { latent: { state: 'ready' as const, loop: null, steps: window } } : {}) }) } : context),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [context, notes, !!steps, tonality, room, place, hasLatent, window],
  );
  const note = played?.note;
  return useMemo(
    () => ({ spectrum, readings, context: merged, panelContext, note, locks, refresh: instrument.refresh, wave, trackReading }),
    [spectrum, readings, merged, panelContext, note, locks, instrument.refresh, wave, trackReading],
  );
}

/**
 * A screen's options from its feeds, the same wherever it is drawn: every feed reaches the screen
 * through here, so none moves in one place and stands still in another. `track` is the host's when
 * it keeps a zoom; the bare track otherwise.
 */
export function screenOptions(
  definition: ModuleDefinition,
  feeds: ScreenFeeds,
  bypassed: boolean,
  playing: boolean,
  track?: TrackView | null,
): ModuleScreenOptions {
  return {
    bypassed,
    playing,
    spectrum: feeds.spectrum,
    readings: feeds.readings,
    track: track !== undefined ? track : definition.track ? { wave: feeds.wave, reading: feeds.trackReading } : null,
    ...(feeds.context ? { context: feeds.context } : {}),
    ...(feeds.locks ? { locks: feeds.locks } : {}),
  };
}

/**
 * A module that captures what is held (Chord's Capture): while `armed`, the live notes played into the
 * dimension (the keys, a MIDI keyboard; never the clip's, never ones Hold keeps) are followed, and on
 * the first release the most that were held at once go to `onCapture`, once. A note already held
 * when it armed doesn't count. Polled only while armed, fast enough for a staccato stab.
 */
const CAPTURE_POLL_MS = 10;
export function useHeldCapture(armed: boolean, dimensionId: string | undefined, onCapture: (keys: number[]) => void): void {
  const take = useRef(onCapture);
  take.current = onCapture;
  useEffect(() => {
    if (!armed || !dimensionId) return undefined;
    const heldNow = () => noteRouter().held()
      .filter((note) => !note.silent && !note.latched && note.destinations.some((d) => d.dimension === dimensionId));
    const before = new Set(heldNow().map((note) => note.id));
    let most: number[] = [];
    const timer = setInterval(() => {
      const held = [...new Set(heldNow().filter((note) => !before.has(note.id)).map((note) => note.pitch))];
      if (held.length >= most.length && held.length) most = held;
      else if (most.length && held.length < most.length) {
        clearInterval(timer);
        take.current(most);
      }
    }, CAPTURE_POLL_MS);
    return () => clearInterval(timer);
  }, [armed, dimensionId]);
}
