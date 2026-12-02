/**
 * @file src/input/lfoBank.ts
 * @description The voice's LFO bank: nine LFOs (1cX … 3cZ) and the World axes that read them.
 *
 * Every value lives in the voice's parameter manager (`lfoBankModel.ts` names them): the LFOs'
 * definitions at their home (axis, dimension), each axis's connection (its on/off, its Offset) per
 * axis and dimension. An axis has no input: it is its own LFO's direct mapping (dimension I's Y
 * reads 1cY); only a module picks an LFO. A hand, MIDI, a room peer, a snapshot and a capability all write
 * those; the bank only follows them, listening to every World dimension pinned, never "the active one".
 *
 * **Only the dimensions that exist** (`setDimensions`, from the rack's hand-off: the dimensions of
 * the body with the most, `lfoDimensionsOf`): an axis of a dimension that doesn't exist moves nothing.
 * The engine hears the count too, for the modules' inputs (`effectiveInput`).
 *
 * **An LFO runs while at least one output reading it is on.** One follower per LFO, not per output,
 * so an axis and a module on one LFO move in step. All off: no follower advances and the loop stops. A module
 * reading the bank computes its LFO in the audio and does not run it here.
 *
 * **One loop for the bank**: rAF while the page shows, a timer while it is hidden (a hidden tab keeps
 * moving what the axes drive). Per tick each running LFO advances once, then each output on writes
 * its axis: its Offset, swung by the LFO (its Shape at its Depth), clipped at the axis's ends. In a
 * room an LFO is landed on the room's seconds and pulled after, so every peer computes the same
 * values and none is ever sent (a clock stream); alone it lands on the seconds the voice's modules
 * count at a Play or a seek and is pulled after, so an axis and a module reading one LFO move together.
 *
 * **The modules hear it in the audio**: every definition change goes to the voice's engine
 * (`setAudio`), which writes it into each unit that reads the bank (`ps_synth.lib`'s `syn.bank`).
 *
 * The rack is the source at load (`load`); a commit of a bank parameter that is not the load's (or a
 * MIDI sweep, once it settles) is an edit of the Orbiter, handed to whoever keeps the rack
 * (`subscribeEdits`: the Studio's draft), once per LFO or connection per tick: one gesture, one edit.
 */
import { AXIS_ROTATION_CONSTRAINTS, getPriority } from '../config/Constants';
import { AXIS_KEYS, WORLD_DIMENSION_KEYS, type AxisKey, type AxisLfoRecord, type LfoDefinitionRecord, type LfoId } from '../rack';
import { advance, cyclesAt, inRange, land, valueAt, type LfoDefinition, type LfoFollower } from '../sync/lfoClock';
import { outputLeadMsFor } from '../sync/orbiterOffset';
import { DEFAULT_METER_ID, sharedBeatsPerBar } from '../sync/meter';
import { deckFor } from '../voice/Deck';
import { isToggleOn } from '../audio/modules/toggleDriver';
import { notesRoomSeed } from '../audio/notes/notesRoom';
import { degreesToRack, rackToDegrees } from '../audio/modules/axisMapping';
import { createInputRouter, type RoutableParameterManager } from './source/InputRouter';
import type { InputSource } from './source/InputSource';
import { lfoOnParam } from './enableParams';
import {
  DEFAULT_LFO_VALUES,
  audioValuesOf,
  dimensionCount,
  LFO_DEFINITION_FIELDS,
  LFO_IDS,
  extractBodyRates,
  fieldValue,
  kickWrite,
  lfoAt,
  lfoHome,
  lfoIndex,
  lfoParam,
  parseLfoParam,
  rateHz,
  rateInWrites,
  rateInsOf,
  recordOfValues,
  valuesOfRecord,
  withField,
  type BodyRates,
  type LfoDefinitionField,
  type LfoRateIn,
  type LfoTempo,
  type LfoValues,
} from './lfoBankModel';

/** The event the bank dispatches on its voice's bus when anything a reader shows changed. */
export const LFO_CHANGED_EVENT = 'orbiters:lfo-changed';

/** The rack's part the bank loads: every LFO, and each World axis's connection by voice dimension. */
export interface LfoBankRecord {
  lfos: Readonly<Record<LfoId, LfoDefinitionRecord>>;
  /** By World dimension (`EW::I` …), then axis: the Offset (0 … 1, 0.5 at rest). */
  axes: Readonly<Record<string, Readonly<Record<AxisKey, AxisLfoRecord>>>>;
}

/** An edit of the Orbiter made on the bank: an LFO's definition, or an axis's connection. */
export type LfoBankEdit =
  | { kind: 'lfo'; id: LfoId; definition: LfoDefinitionRecord }
  | { kind: 'axis'; dimensionId: string; axis: AxisKey; connection: AxisLfoRecord };

/**
 * The voice's audio side (its engine's musical-time feed): where the nine definitions go for the
 * modules that read them, and the seconds their free LFOs count (null while the audio clock stands).
 */
export interface LfoBankAudio {
  setLfoBank(values: Readonly<Record<string, number>>): void;
  lfoSeconds(): number | null;
  /** Raised at every transport start, stop or jump on which the modules' free LFOs land. */
  lfoLandings(): number;
  /** How many dimensions exist (the body with the most): a module's LFO input of a dimension that doesn't is heard as its place's (`effectiveInput`). */
  setLfoDimensions(dimensions: number): void;
}

/** The slice of the voice's ParameterManager the bank reads and writes. */
export interface LfoBankParameterManager extends RoutableParameterManager {
  subscribe(controller: object, name: string, priority: number, dimensionId: string | null): void;
  unsubscribe(controller: object, name: string): void;
  getDimensionValue(name: string, dimensionId?: string | null): number | null | undefined;
  setDimensionValue(name: string, dimensionId: string, value: number, sourceController?: unknown, priority?: number, options?: { updateIntent?: 'live' | 'commit' }): unknown;
  getParameter?(name: string): { min?: number; max?: number; isMultidimensional?: boolean; activeDimensionId?: string | null } | null | undefined;
}

interface ChangeMeta {
  reason?: string;
  priority?: number;
  updateIntent?: string;
  sourceController?: unknown;
}

/** One LFO of the bank as it runs. */
interface Runner {
  id: LfoId;
  slot: number;
  values: LfoValues;
  /** Its definition for the clock, rewritten in place each tick. */
  clock: LfoDefinition;
  follower: LfoFollower;
  /** Where the room's clock puts it, rewritten in place each tick. */
  target: LfoFollower;
  /** The seconds it is already on (the room's, the modules' alone): the first tick on them lands there, the rest are pulled. */
  onClock: 'room' | 'alone' | null;
  running: boolean;
}

/** One axis's connection to its own LFO in one World dimension. */
interface Output {
  axis: AxisKey;
  dimensionId: string;
  /** Its own LFO: the axis's in the dimension. */
  lfo: LfoId;
  on: boolean;
  /** Degrees. */
  offset: number;
}

const AXIS_RANGE = AXIS_ROTATION_CONSTRAINTS as { min: number; max: number; equilibrium?: number };
const AXIS_REST = AXIS_RANGE.equilibrium ?? 0;
/** The bank listens before every other follower of these values. */
const LISTEN_PRIORITY = 0;
/** A hidden tab ticks this often. */
const HIDDEN_TICK_MS = 33;
/** MIDI writes at this priority, live: a sweep is an edit once it has been still this long (as the Mixer's faders). */
const MIDI_PRIORITY = getPriority('MIDI');
const MIDI_SETTLE_MS = 250;
/** Who writes a kick or a rate-in pick: a hand's press, at a knob's priority. */
const ACTION_SOURCE = Object.freeze({ source: 'LfoBank:action' });
const ACTION_PRIORITY = getPriority('webaudio-knob');

/** Every parameter the bank follows, with the World dimensions it is followed in. */
const FOLLOWED: readonly string[] = Object.freeze(AXIS_KEYS.flatMap((axis) => [
  ...LFO_DEFINITION_FIELDS.map((field) => lfoParam(axis, field)),
  lfoOnParam(axis),
  lfoParam(axis, 'offset'),
]));

export interface LfoBankOptions {
  /** The voice's event bus (window for the lone voice): `LFO_CHANGED_EVENT` goes out on it. */
  eventBus?: EventTarget | null;
  /** The voice whose deck sets the tempo and the room's seconds (null: the active voice). */
  voiceId?: string | null;
}

export class LfoBank {
  private readonly pm: LfoBankParameterManager;
  private readonly bus: EventTarget | null;
  private readonly voiceId: string | null;
  private readonly runners: Runner[];
  private readonly outputs = new Map<string, Output>();
  private readonly sources: Record<AxisKey, InputSource>;
  private readonly listener = { onParameterChanged: (name: string, value: number, dimensionId: string | null, meta?: ChangeMeta) => this.onParam(name, value, dimensionId, meta) };
  private readonly edits = new Set<(edit: LfoBankEdit) => void>();
  /** Edits of this tick, by what they edit (`lfo|<id>`, `axis|<axis>|<dim>`): handed on after it. */
  private readonly queued = new Set<string>();
  /** A MIDI sweep's edit, waiting for the sweep to settle. */
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();
  private audio: LfoBankAudio | null = null;
  /** How many dimensions exist (1 … 3, the body with the most): only their LFOs are on offer. */
  private dims = WORLD_DIMENSION_KEYS.length;
  /** How many of the World's dimensions are switched on (1 … 3): only their axes move. */
  private worldDims = WORLD_DIMENSION_KEYS.length;
  private bodies: BodyRates | null = null;
  private bodiesKey: string | null = null;
  private loading = false;
  /** Handing an edit to its listeners: a load they make now is the edit handed back. */
  private echoing = false;
  private loaded: LfoBankRecord | null = null;
  private loadedKey: string | null = null;
  private pendingLoad = false;
  private handle: number | ReturnType<typeof setTimeout> | null = null;
  private handleKind: 'raf' | 'timeout' | null = null;
  private lastTick: number | null = null;
  /** The feed's landing count at the last tick alone (null in a room, or before any): a new one is a Play, a stop or a seek. */
  private lastLandings: number | null = null;
  private deckUnsub: (() => void) | null = null;
  private disposed = false;
  private readonly onVisibility = () => {
    if (!this.handle) return;
    this.cancelTick();
    this.tick();
    this.schedule();
  };

  constructor(pm: LfoBankParameterManager, { eventBus = null, voiceId = null }: LfoBankOptions = {}) {
    this.pm = pm;
    this.bus = eventBus ?? (typeof window !== 'undefined' ? window : null);
    this.voiceId = voiceId;
    this.runners = LFO_IDS.map((id) => ({
      id,
      slot: lfoIndex(id),
      values: { ...DEFAULT_LFO_VALUES },
      clock: { hz: DEFAULT_LFO_VALUES.hz, shape: 0, amplitude: 1, start: 0 },
      follower: { phase: 0, cycle: 0 },
      target: { phase: 0, cycle: 0 },
      onClock: null,
      running: false,
    }));
    for (const dimensionId of WORLD_DIMENSION_KEYS) {
      for (const axis of AXIS_KEYS) {
        this.outputs.set(`${axis}|${dimensionId}`, { axis, dimensionId, lfo: lfoAt(axis, dimensionId)!, on: false, offset: AXIS_REST });
      }
    }
    // A clock stream: absolute samples, nobody's hand, the same on every peer of a room.
    const router = createInputRouter(pm);
    this.sources = Object.fromEntries(AXIS_KEYS.map((axis) => [axis, router.source(`LfoBank:${axis}`, getPriority(`lfo-${axis}`), { stream: 'clock' })])) as Record<AxisKey, InputSource>;
    // Parked by the manager until each is registered, then replayed: the bank follows every value
    // from its first, whichever comes first.
    for (const name of FOLLOWED) {
      for (const dimensionId of WORLD_DIMENSION_KEYS) pm.subscribe(this.listener, name, LISTEN_PRIORITY, dimensionId);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility, { passive: true });
  }

  // ── reads ────────────────────────────────────────────────────────────────

  /**
   * The LFO an axis reads in a World dimension (the active one when none is named): always its own,
   * that axis's in the dimension. A dimension that is not the World's reads dimension I's.
   */
  lfoOf(axis: AxisKey, dimensionId: string | null = null): LfoId {
    return lfoAt(axis, dimensionId ?? this.activeDimension(axis)) ?? lfoAt(axis, WORLD_DIMENSION_KEYS[0])!;
  }

  /** How many dimensions exist (1 … 3, the body with the most): their LFOs are the ones on offer. */
  dimensions(): number {
    return this.dims;
  }

  /**
   * How many dimensions exist now: those of the Orbiter's body with the most (null: all). `world` is how many of the
   * World's are switched on (default: `count`): an axis of a World dimension that is off moves
   * nothing, even when a Moon or a Star has that dimension. The modules' units hear `count` too.
   */
  setDimensions(count: number | null, world: number | null = count): void {
    const next = dimensionCount(count);
    const nextWorld = Math.min(next, dimensionCount(world));
    if (next === this.dims && nextWorld === this.worldDims) return;
    const heard = next !== this.dims;
    this.dims = next;
    this.worldDims = nextWorld;
    if (heard) this.audio?.setLfoDimensions(next);
    this.follow();
    this.changed();
  }

  /** Whether an axis's output is on in a World dimension (the active one when none is named). */
  isOn(axis: AxisKey, dimensionId: string | null = null): boolean {
    return this.outputOf(axis, dimensionId)?.on ?? false;
  }

  /** An LFO's values (a copy). */
  definition(id: LfoId): LfoValues {
    return { ...this.runners[lfoIndex(id)].values };
  }

  /** The rate an LFO runs at now, Hz: derived from its rate in, the World and the tempo. */
  rateHz(id: LfoId): number {
    return rateHz(this.runners[lfoIndex(id)].values, this.bodies, this.tempo());
  }

  /** Whether an LFO is running (an output reading it is on). */
  running(id: LfoId): boolean {
    return this.runners[lfoIndex(id)].running;
  }

  /** The rate ins an LFO can take in this World (all of them before the World has spoken). */
  rateIns(): LfoRateIn[] {
    return rateInsOf(this.bodies);
  }

  /** The World's bodies' rates, Hz (only the ones it carries). */
  bodyRates(): BodyRates {
    return this.bodies ?? {};
  }

  // ── acting on an LFO ─────────────────────────────────────────────────────

  /** An LFO's rate an octave down or up (×½ / ×2), from its own values: a body's octave, else its Hz. */
  kick(id: LfoId, step: -1 | 1): void {
    const next = kickWrite(this.runners[lfoIndex(id)].values, step, this.bodies);
    if (next) this.writeLfo(id, [[next.field, next.value]]);
  }

  /** Where an LFO's rate comes from. To Hz it keeps the rate heard; to a body, at the body's own octave. */
  setRateIn(id: LfoId, rateIn: LfoRateIn): void {
    this.writeLfo(id, rateInWrites(this.runners[lfoIndex(id)].values, rateIn, this.rateHz(id)));
  }

  /** A hand's commit of an LFO's fields at its home: one gesture, so one edit. */
  private writeLfo(id: LfoId, writes: ReadonlyArray<readonly [LfoDefinitionField, number]>): void {
    const { axis, dimensionId } = lfoHome(id);
    for (const [field, value] of writes) {
      this.pm.setDimensionValue(lfoParam(axis, field), dimensionId, value, ACTION_SOURCE, ACTION_PRIORITY, { updateIntent: 'commit' });
    }
  }

  // ── the audio ─────────────────────────────────────────────────────────────

  /**
   * The voice's audio engine (null: none now). The modules that read the bank hear its definitions
   * from here on; its LFOs' seconds pull the followers, so an axis and a module on one LFO agree.
   */
  setAudio(audio: LfoBankAudio | null): void {
    this.audio = audio;
    this.audio?.setLfoDimensions(this.dims);
    this.sendAudio();
  }

  private sendAudio(): void {
    this.audio?.setLfoBank(audioValuesOf(this.runners.map((runner) => runner.values), this.bodies));
  }

  // ── the World and the rack ────────────────────────────────────────────────

  /** The World this voice plays: its bodies' rates. The same World again changes nothing. */
  setWorld(world: unknown): void {
    const bodies = extractBodyRates(world);
    if (!bodies) return;
    const key = JSON.stringify(Object.entries(bodies).sort(([a], [b]) => (a < b ? -1 : 1)));
    if (key === this.bodiesKey) return;
    this.bodiesKey = key;
    this.bodies = bodies;
    this.sendAudio();
    this.changed();
  }

  /**
   * The Orbiter's bank, from its rack (null: every LFO and connection at its default). Written into
   * the parameters only where they differ; the same bank again writes nothing. Before the parameters
   * are registered it is kept, and written by `registered`.
   */
  load(record: LfoBankRecord | null): void {
    const bank = record ?? DEFAULT_BANK;
    const key = JSON.stringify(bank);
    if (key === this.loadedKey && !this.pendingLoad) return;
    this.loaded = bank;
    this.loadedKey = key;
    // The draft handing back the edit the bank is reporting: the parameters already hold it, and
    // writing the rest of the record now would undo values still on their way (a glide landing one
    // value after another, a knob mid-turn).
    if (this.echoing) return;
    // A load replaces what an edit waiting on its tick or a MIDI sweep settling would report: handed
    // on after it, the loaded values would come back as an edit (an undo's, a redo step lost).
    this.queued.clear();
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
    this.write(bank);
  }

  /** The parameters are registered (the voice's edit mode): a bank loaded before is written now. */
  registered(): void {
    if (this.pendingLoad && this.loaded) this.write(this.loaded);
  }

  /** Hear the edits made on the bank (a commit that is not a load): the Studio keeps them in its draft. */
  subscribeEdits(listener: (edit: LfoBankEdit) => void): () => void {
    this.edits.add(listener);
    return () => this.edits.delete(listener);
  }

  /** Hear anything a reader shows change (an output, an LFO's definition, the World). */
  subscribe(listener: () => void): () => void {
    this.bindTempo();
    const handler = () => listener();
    this.bus?.addEventListener(LFO_CHANGED_EVENT, handler);
    return () => this.bus?.removeEventListener(LFO_CHANGED_EVENT, handler);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.audio = null;
    this.deckUnsub?.();
    this.deckUnsub = null;
    for (const name of FOLLOWED) this.pm.unsubscribe(this.listener, name);
    this.edits.clear();
    this.queued.clear();
    for (const timer of this.settling.values()) clearTimeout(timer);
    this.settling.clear();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  // ── following the parameters ──────────────────────────────────────────────

  private onParam(name: string, value: number, dimensionId: string | null, meta?: ChangeMeta): void {
    if (!dimensionId || !WORLD_DIMENSION_KEYS.includes(dimensionId)) return;
    const parsed = parseLfoParam(name);
    if (!parsed) return;
    const { axis, field } = parsed;
    const output = this.outputs.get(`${axis}|${dimensionId}`)!;
    let structural = false;
    if (field === 'on') {
      const on = isToggleOn(value);
      structural = on !== output.on;
      output.on = on;
    } else if (field === 'offset') {
      output.offset = Number.isFinite(value) ? value : AXIS_REST;
    } else {
      const runner = this.runners[lfoIndex(lfoAt(axis, dimensionId)!)];
      runner.values = withField(runner.values, field as LfoDefinitionField, Number(value));
      if (!this.loading) this.sendAudio();
    }
    if (structural) this.follow();
    // The Offset is the axis's parameter, read where it is shown: nothing the bank's readers show moves.
    if (field !== 'offset') this.changed();
    // An edit of the Orbiter: a commit that is neither the load nor a registration's replay, or a
    // MIDI sweep once it settles (MIDI writes live, as a hand mid-turn). The on/off is play, never saved.
    if (this.loading || field === 'on' || !this.edits.size) return;
    const key = field === 'offset' ? `axis|${axis}|${dimensionId}` : `lfo|${lfoAt(axis, dimensionId)!}`;
    const commit = meta?.updateIntent === 'commit' && (meta.reason === 'value-change' || meta.reason === 'unchanged-commit');
    if (commit) {
      this.clearSettle(key);
      this.queueEdit(key);
    } else if (meta?.updateIntent !== 'commit' && meta?.priority === MIDI_PRIORITY && meta.sourceController != null) {
      this.clearSettle(key);
      this.settling.set(key, setTimeout(() => {
        this.settling.delete(key);
        this.queueEdit(key);
      }, MIDI_SETTLE_MS));
    }
  }

  /**
   * One gesture is one edit: every write of the same LFO (or the same connection) in this tick is
   * handed on once, after it, with the values it left (picking Hz writes the Hz, then the rate in).
   */
  private queueEdit(key: string): void {
    const first = !this.queued.size;
    this.queued.add(key);
    if (first) queueMicrotask(() => this.flushEdits());
  }

  private flushEdits(): void {
    if (this.disposed || !this.queued.size) return;
    const keys = [...this.queued];
    this.queued.clear();
    const edits = keys.map((key): LfoBankEdit => {
      const [kind, a, b] = key.split('|');
      if (kind === 'lfo') return { kind: 'lfo', id: a as LfoId, definition: recordOfValues(this.runners[lfoIndex(a as LfoId)].values) };
      const output = this.outputs.get(`${a}|${b}`)!;
      return { kind: 'axis', dimensionId: b, axis: a as AxisKey, connection: { offset: degreesToRack(output.offset) } };
    });
    this.echoing = true;
    try {
      for (const edit of edits) this.edits.forEach((listener) => listener(edit));
    } finally {
      this.echoing = false;
    }
  }

  private clearSettle(key: string): void {
    const timer = this.settling.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.settling.delete(key);
  }

  /** Which LFOs run now: the ones an output on reads. Starts or stops the loop. */
  private follow(): void {
    const wanted = new Set<LfoId>();
    for (const output of this.outputs.values()) if (this.moves(output)) wanted.add(output.lfo);
    for (const runner of this.runners) {
      const run = wanted.has(runner.id);
      // Started again, it lands where the modules' LFO is (the room's seconds, or the voice's modules'
      // alone); with no audio running yet it carries on from where it stopped.
      if (run && !runner.running) runner.onClock = null;
      runner.running = run;
    }
    if (wanted.size) this.start();
    else this.stop();
  }

  private write(bank: LfoBankRecord): void {
    let missing = false;
    const set = (name: string, dimensionId: string, value: number) => {
      if (!this.pm.getParameter?.(name)?.isMultidimensional) {
        missing = true;
        return;
      }
      if (this.pm.getDimensionValue(name, dimensionId) === value) return;
      // No source: a system write, as a boot's, which a room's write gate lets through.
      this.pm.setDimensionValue(name, dimensionId, value, null, 0, { updateIntent: 'commit' });
    };
    this.loading = true;
    try {
      for (const id of LFO_IDS) {
        const { axis, dimensionId } = lfoHome(id);
        const values = valuesOfRecord(bank.lfos[id]);
        for (const field of LFO_DEFINITION_FIELDS) set(lfoParam(axis, field), dimensionId, fieldValue(values, field));
      }
      for (const dimensionId of WORLD_DIMENSION_KEYS) {
        for (const axis of AXIS_KEYS) {
          set(lfoParam(axis, 'offset'), dimensionId, rackToDegrees(bank.axes[dimensionId]?.[axis]?.offset ?? 0.5));
        }
      }
    } finally {
      this.loading = false;
    }
    // The units hear the loaded bank once, not once per field written.
    this.sendAudio();
    this.pendingLoad = missing;
  }

  // ── running ──────────────────────────────────────────────────────────────

  private start(): void {
    if (this.handle || this.disposed) return;
    this.lastTick = null;
    this.tick();
    this.schedule();
  }

  private stop(): void {
    this.cancelTick();
    this.lastTick = null;
    this.lastLandings = null;
  }

  private cancelTick(): void {
    if (this.handle == null) return;
    if (this.handleKind === 'raf') cancelAnimationFrame(this.handle as number);
    else clearTimeout(this.handle as ReturnType<typeof setTimeout>);
    this.handle = null;
    this.handleKind = null;
  }

  private schedule(): void {
    if (this.disposed || !this.runners.some((runner) => runner.running)) return;
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    if (visible && typeof requestAnimationFrame === 'function') {
      this.handleKind = 'raf';
      this.handle = requestAnimationFrame((now) => {
        this.handle = null;
        this.tick(now);
        this.schedule();
      });
      return;
    }
    this.handleKind = 'timeout';
    this.handle = setTimeout(() => {
      this.handle = null;
      this.tick();
      this.schedule();
    }, HIDDEN_TICK_MS);
  }

  /** One step: each running LFO advances once, then each output on writes its axis. */
  private tick(rafNow: number | null = null): void {
    const now = rafNow ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = this.lastTick == null ? 0 : Math.max(0, (now - this.lastTick) / 1000);
    this.lastTick = now;
    // In a room the room's seconds; alone the ones the voice's modules count (from the transport's
    // last start or jump), so an axis and a module on one LFO agree. Neither (no audio running yet):
    // free.
    const room = this.roomSeconds();
    const alone = room === null ? this.audio?.lfoSeconds() ?? null : null;
    const seconds = room ?? alone;
    const clock = room !== null ? 'room' : alone !== null ? 'alone' : null;
    // Alone, the modules' seconds start again at a Play and move at a seek, and the DSP lands there:
    // the feed counts those landings (the transport's own start, stop and jump), and so lands here.
    const landings = alone !== null ? this.audio!.lfoLandings() : null;
    const jumped = landings !== null && landings !== this.lastLandings;
    this.lastLandings = landings;
    const tempo = this.tempo();
    for (const runner of this.runners) {
      if (!runner.running) continue;
      const hz = rateHz(runner.values, this.bodies, tempo);
      runner.clock.hz = hz;
      runner.clock.shape = runner.values.shape;
      runner.clock.amplitude = runner.values.depth;
      // Landed where the modules are on its first tick on these seconds, and alone at a Play or a
      // seek too (as the DSP lands). Otherwise pulled (±½ speed at most), so a rate change bends the
      // phase, never jumps it.
      const target = seconds === null ? null : cyclesAt(hz, seconds, runner.target);
      if (target && (runner.onClock !== clock || (clock === 'alone' && jumped))) land(runner.follower, target);
      else advance(runner.follower, hz, dt, target);
      runner.onClock = clock;
    }
    // A random shape draws from (room, the LFO's index, cycle), as `syn.lfo` does in a module (the
    // room's seed, 0 alone): an axis and a module on one LFO step to the same values.
    const seed = notesRoomSeed();
    const mid = (AXIS_RANGE.min + AXIS_RANGE.max) / 2;
    const half = (AXIS_RANGE.max - AXIS_RANGE.min) / 2;
    for (const output of this.outputs.values()) {
      if (!this.moves(output)) continue;
      const runner = this.runners[lfoIndex(output.lfo)];
      // Swung around the Offset (an axis value, as a share of the range's half from its middle).
      const center = (output.offset - mid) / half;
      const value = inRange(center + valueAt(runner.clock, runner.follower, seed, runner.slot), AXIS_RANGE.min, AXIS_RANGE.max);
      this.sources[output.axis].set(output.axis, value, { kind: 'raw', dim: output.dimensionId });
    }
  }

  // ── the voice's deck: the tempo and the room's seconds ────────────────────

  private deck(): { tempo?: number; meter?: string; syncEnabled?: boolean; orbiterOffsetMs?: number | null; getSharedClockState?: () => { joined?: boolean; sessionSec?: number } | null; onChange?: (listener: (snapshot: unknown, reason: string) => void) => () => void } | null {
    try {
      return deckFor(this.voiceId) as never;
    } catch {
      return null;
    }
  }

  private tempo(): LfoTempo | null {
    const deck = this.deck();
    const bpm = Number(deck?.tempo);
    if (!Number.isFinite(bpm) || bpm <= 0) return null;
    const perBar = Number(sharedBeatsPerBar(deck?.meter ?? DEFAULT_METER_ID));
    return { bpm, beatsPerBar: Number.isFinite(perBar) && perBar > 0 ? perBar : 4 };
  }

  /** The room's session seconds as this peer hears them (led as its modules are), or null alone. */
  private roomSeconds(): number | null {
    const deck = this.deck();
    const state = deck?.getSharedClockState?.();
    const seconds = state?.joined === true ? Number(state.sessionSec) : NaN;
    if (!Number.isFinite(seconds)) return null;
    return deck!.syncEnabled === true ? seconds + outputLeadMsFor(deck) / 1000 : seconds;
  }

  /** A tempo or meter change moves every Beats rate: readers hear it (the loop reads it each tick). */
  private bindTempo(): void {
    if (this.deckUnsub) return;
    const deck = this.deck();
    if (!deck?.onChange) return;
    this.deckUnsub = deck.onChange((_snapshot, reason) => {
      if (reason === 'bpm' || reason === 'meter') this.changed();
    });
  }

  /** An axis's output in a World dimension (the active one when none is named). */
  private outputOf(axis: AxisKey, dimensionId: string | null): Output | undefined {
    return this.outputs.get(`${axis}|${dimensionId ?? this.activeDimension(axis)}`);
  }

  /** An output moves its axis while it is on, in a World dimension that is switched on. */
  private moves(output: Output): boolean {
    return output.on && WORLD_DIMENSION_KEYS.indexOf(output.dimensionId) < this.worldDims;
  }

  private activeDimension(axis: AxisKey): string {
    const active = this.pm.getParameter?.(lfoParam(axis, 'offset'))?.activeDimensionId;
    return active && WORLD_DIMENSION_KEYS.includes(active) ? active : WORLD_DIMENSION_KEYS[0];
  }

  private changed(): void {
    if (!this.bus || typeof this.bus.dispatchEvent !== 'function') return;
    try {
      this.bus.dispatchEvent(new CustomEvent(LFO_CHANGED_EVENT));
    } catch {
      // a bus that cannot dispatch: nobody to tell
    }
  }
}

/** Every LFO at its default and every axis at rest. */
const DEFAULT_BANK: LfoBankRecord = Object.freeze({
  lfos: Object.freeze(Object.fromEntries(LFO_IDS.map((id) => [id, recordOfValues(DEFAULT_LFO_VALUES)]))) as Record<LfoId, LfoDefinitionRecord>,
  axes: Object.freeze({}),
});
