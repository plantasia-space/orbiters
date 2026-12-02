/** A fixed signal chain on the caller's context. Sources, destination and protection belong to the host. */
import { MODULE_CATALOG } from '../audio/modules/catalog';
import { createModuleInserts } from '../audio/modules/engines/faust/moduleInserts';
import { createNoteHeads, type NoteHeadSlot } from '../audio/modules/engines/faust/noteHeads';
import type { FaustNotesUnit } from '../audio/modules/engines/faust/notesUnit';
import { createMusicalTimeFeed, type MusicalTimeFeed, type MusicalTimeReading } from '../audio/modules/engines/faust/musicalTimeFeed';
import { createReadingsTap } from '../audio/modules/engines/faust/faustHost';
import { createSpectrumTap } from '../audio/levelTap';
import { type HostInstrumentPorts, type InstrumentUnit, type NoteOn, type NoteOff } from '../audio/modules/instrumentHost';
import { type LatentReading, type ModuleDefinition, type ParamValue } from '../audio/modules/schema';
import type { ClipProgram } from '../audio/modules/engines/faust/clipPlayer';
import { validateModuleChain } from '../rack/validate';
import type { RackSlot } from '../rack/types';
import { DEFAULT_TONALITY, type Tonality } from '../sync/tonality';
import { bankInputKey, findParam, listParams, paramFits, parseBankKey, type ModuleManifest, type PanelLfoBank, type ParamValues } from '../audio/modules/schema';
import { LFO_DEFINITION_FIELDS, type LfoDefinitionField } from '../input/lfoBankModel';
import { connectionInput } from '../audio/modules/sections';
import { chainLfoBankOn } from './chainLfoBank';

let chainNumber = 0;

export type ChainSlot = NoteHeadSlot;
export interface ChainOptions {
  modules: readonly (string | ChainSlot)[];
  /** Positional URL keys (1.mix), or unprefixed keys for the first module. Values are checked against the manifest. */
  set?: Readonly<Record<string, string>>;
  musicalTime?: MusicalTimeFeed;
  readTime?: () => MusicalTimeReading;
  /** A track instrument uses the caller's playback ports. */
  hostPorts?: HostInstrumentPorts;
  dimension?: string;
  tonality?: Tonality;
}

export interface ModuleChainCore {
  readonly context: BaseAudioContext;
  readonly dimension: string;
  readonly input: AudioNode;
  readonly output: AudioNode;
  readonly slots: readonly ChainSlot[];
  readonly definitions: readonly ModuleDefinition[];
  /** Rejects if any unit fails. Call before connecting or playing. */
  readonly ready: Promise<void>;
  noteOn(note: NoteOn): void;
  noteOff(note: NoteOff): void;
  allNotesOff(): void;
  setParam(slotId: string, key: string, value: ParamValue): void;
  /** Validate a batch before changing anything (including whole-chain lane budgets). */
  setParams(values: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>): void;
  setBypass(slotId: string, bypass: number): void;
  setClip(clip: ClipProgram | null): void;
  target(): FaustNotesUnit | null;
  /** What its Latent Generator plays now, or null with none. Display only. */
  latentReading(): LatentReading | null;
  outputOf(slotId: string): AudioNode | null;
  spectrum(slotId: string, frequencies: readonly number[]): ReturnType<typeof createSpectrumTap> | null;
  readings(slotId: string, labels: readonly string[]): ReturnType<typeof createReadingsTap> | null;
  time(): MusicalTimeReading;
  tonality(): Tonality;
  setTonality(value: Tonality): void;
  updateTime(jump?: boolean): void;
  locks(): ReturnType<InstrumentUnit['locks']>;
  /** The chain's own LFO bank, as its panels read it (a new object after a change). */
  lfoBank(): PanelLfoBank;
  subscribe(listener: () => void): () => void;
  version(): number;
  dispose(): void;
}

/** Strict host writes: URL numeric strings are decoded only at the URL boundary. A `bank:` key is the chain's LFO bank's, not a slot's: left out here. */
function checkedValues(manifest: ModuleManifest, given: Readonly<Record<string, unknown>>, url = false): ParamValues {
  return Object.fromEntries(Object.entries(given).filter(([key]) => {
    const bank = parseBankKey(key);
    if (bank && !findParam(manifest, bankInputKey(bank.prefix))) throw new Error(`unknown parameter ${key}`);
    return !bank;
  }).map(([key, raw]) => {
    const param = findParam(manifest, key);
    if (!param) throw new Error(`unknown parameter ${key}`);
    const numeric = param.type === 'float' || param.type === 'int';
    const value = url && numeric && typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (!paramFits(manifest, param, value) || (numeric && (!Number.isFinite(value) || (param.type === 'int' && !Number.isInteger(value))))) {
      throw new Error(`invalid value for parameter ${key}`);
    }
    return [key, value as ParamValue];
  }));
}

/** The `set` keys of the module at position i (1.mix; an unprefixed key is the first module's). */
function givenAt(set: Readonly<Record<string, string>>, i: number): Record<string, string> {
  const given: Record<string, string> = {};
  for (const [key, value] of Object.entries(set)) {
    const match = /^(\d+)\.(.+)$/.exec(key);
    if (match ? Number(match[1]) === i + 1 : i === 0) given[match ? match[2] : key] = value;
  }
  return given;
}

/**
 * The tempo a chain's bank reads, from its `time` alone. Made out here, not inside `createChain`: the
 * bank outlives the chain that made it on a passed-in feed, and a closure made in there would keep that
 * chain's whole scope (its units, its slots) alive with it.
 */
const tempoOf = (time: () => { tempoBpm: number; bar: { n: number; d: number } }) => () => {
  const { tempoBpm, bar } = time();
  return { bpm: tempoBpm, beatsPerBar: bar.n / bar.d };
};

/** The `bank:` keys among a slot's values: its LFO's, not the slot's own (`chainSlots` leaves them out). */
const bankKeysOf = (values: Readonly<Record<string, unknown>> = {}): Record<string, ParamValue> => Object.fromEntries(Object.entries(values).filter(([key]) => parseBankKey(key))) as Record<string, ParamValue>;

export function chainSlots(modules: ChainOptions['modules'], set: ChainOptions['set'] = {}): ChainSlot[] {
  return modules.map((asked, i) => {
    const slot = typeof asked === 'string' ? { slotId: String(i + 1), moduleId: asked.startsWith('ps.') ? asked : `ps.${asked}` } : asked;
    const definition = MODULE_CATALOG.get(slot.moduleId);
    if (!definition) throw new Error(`unknown module ${slot.moduleId}`);
    const given = givenAt(set, i);
    const params = {
      ...Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])),
      ...checkedValues(definition.manifest, slot.params ?? {}),
      ...checkedValues(definition.manifest, given, true),
    };
    return { ...slot, params };
  });
}

export function checkChain(slots: readonly ChainSlot[]): void {
  const ids = new Set(slots.map((slot) => slot.slotId));
  if (ids.size !== slots.length) throw new Error('chain slot ids must be unique');
  const stored: RackSlot[] = slots.map((slot) => ({ ...slot, moduleVersion: MODULE_CATALOG.get(slot.moduleId)?.version ?? null, params: slot.params ?? {} }));
  const checked = validateModuleChain(stored, { resolveKind: MODULE_CATALOG.resolveKind, resolveNotes: MODULE_CATALOG.resolveNotes });
  if (!checked.ok) throw new Error(checked.errors.map((error) => error.message).join('; '));
}

/** Construction validates synchronously; ready settles only after every unit has built. */
export function createChain(context: BaseAudioContext, options: ChainOptions): ModuleChainCore {
  const slots = chainSlots(options.modules, options.set);
  checkChain(slots);
  const definitions = slots.map((slot) => MODULE_CATALOG.get(slot.moduleId)!);
  if (definitions.some((definition) => definition.manifest.render === 'engine')) throw new Error('this module needs the Studio routing');
  const instrumentAt = definitions.findIndex((definition) => definition.kind === 'instrument');
  const instrument = definitions[instrumentAt];
  const host = instrument && 'host' in instrument ? instrument.host : null;
  if (host && !options.hostPorts) throw new Error('a track instrument needs hostPorts');
  const dimension = options.dimension ?? `module-chain-${++chainNumber}`;
  let tonality = options.tonality ?? DEFAULT_TONALITY;
  const anchor = context.currentTime;
  const time = options.readTime ?? (() => ({ running: true, beats: (context.currentTime - anchor) * 2, beatsPerSec: 2, tempoBpm: 120, loop: null, bar: { n: 4, d: 4 } }));
  const musicalTime = options.musicalTime ?? createMusicalTimeFeed({ nowSec: () => context.currentTime, sampleRate: () => context.sampleRate, read: time });
  const inserts = createModuleInserts({ context, resolve: (id) => MODULE_CATALOG.get(id), musicalTime });
  inserts.setPlacement({ body: 'world', dimension: 'I', stage: 0, stageWidth: 1 });
  // Its own owner: a chain's compiles never show on a Studio's panels.
  const buildOwner = `module-chain-owner-${++chainNumber}`;
  const heads = createNoteHeads({ owner: () => buildOwner, context: () => context, resolve: (id) => MODULE_CATALOG.get(id), musicalTime, tonality: () => tonality, connect: (node) => node.connect(inserts.stage.input) });
  let unit: InstrumentUnit | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = () => { version += 1; listeners.forEach((listener) => listener()); };
  // Its own LFO bank: a slot's `bank:` control turns the LFO the slot's connection reads, for every
  // slot of the chain reading it. On a shared feed the bank is shared: a write from any chain on it
  // is a change of this one's too. Its own writes inside `setParams` are told once, by `setParams`.
  const { bank, owner } = chainLfoBankOn(musicalTime, tempoOf(time));
  let writing = false;
  const unsubscribeBank = bank.subscribe(() => { if (!writing) changed(); });
  const writeBank = (slot: ChainSlot, given: Readonly<Record<string, ParamValue>>) => {
    // A rate in before the rate it sets: picking Hz writes the rate heard into Hz.
    const entries = Object.entries(given).sort(([a], [b]) => Number(parseBankKey(b)?.field === 'rate-in') - Number(parseBankKey(a)?.field === 'rate-in'));
    for (const [key, value] of entries) {
      const at = parseBankKey(key);
      if (!at || !(LFO_DEFINITION_FIELDS as readonly string[]).includes(at.field)) continue;
      const input = connectionInput(MODULE_CATALOG.get(slot.moduleId)!.manifest, slot.params, at.prefix);
      if (input) bank.write(input, at.field as LfoDefinitionField, value as number | string);
    }
  };
  // The bank keys asked at creation (a slot's params, then the URL's `set`), on the LFO each slot reads.
  // Only by the bank's owner: a chain joining a feed's bank finds it as the owner set it.
  if (owner) slots.forEach((slot, i) => {
    const asked = options.modules[i];
    writeBank(slot, { ...bankKeysOf(typeof asked === 'string' ? {} : asked.params), ...bankKeysOf(givenAt(options.set ?? {}, i)) });
  });
  const setParams = (values: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>) => {
    if (disposed) return;
    for (const id of Object.keys(values)) if (!slots.some((slot) => slot.slotId === id)) throw new Error(`unknown slot ${id}`);
    const next = slots.map((slot) => {
      const given = values[slot.slotId];
      if (!given) return slot;
      const definition = MODULE_CATALOG.get(slot.moduleId)!;
      return { ...slot, params: { ...slot.params, ...checkedValues(definition.manifest, given) } };
    });
    checkChain(next);
    writing = true;
    try {
      next.forEach((slot, i) => {
        slots[i].params = slot.params;
        // After the slot's own values: an input written in the same batch is the LFO its bank keys turn.
        if (values[slot.slotId]) writeBank(slots[i], values[slot.slotId]);
        for (const key of Object.keys(values[slot.slotId] ?? {})) {
          if (parseBankKey(key)) continue;
          const value = slot.params![key];
          if (host && slot.slotId === slots[instrumentAt].slotId) unit?.setParam(key, value);
          else if (!inserts.setParam(slot.slotId, key, value)) heads.setParam(dimension, slot.slotId, key, value);
        }
      });
    } finally { writing = false; }
    changed();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubscribeBank();
    heads.dispose();
    unit?.dispose();
    inserts.dispose();
    listeners.clear();
    if (!options.musicalTime) musicalTime.dispose();
  };
  const effectSlots = slots.filter((_, i) => definitions[i].kind === 'effect');
  const ready = (async () => {
    try {
      if (!(await inserts.sync(effectSlots))) throw new Error('the audio chain did not build');
      if (disposed) throw new Error('the chain was disposed');
      if (host) {
        unit = host.createUnit(options.hostPorts!, slots[instrumentAt].params ?? {});
        unit.setBypass(slots[instrumentAt].bypass ?? 0);
        unit.output.connect(inserts.stage.input);
      } else if (instrumentAt >= 0 && !(await heads.sync(dimension, slots.slice(0, instrumentAt + 1)))) {
        throw new Error('the note chain did not build');
      }
      if (disposed) throw new Error('the chain was disposed');
      // Writes during asynchronous compilation are part of the opening state too.
      setParams(Object.fromEntries(slots.map((slot) => [slot.slotId, slot.params ?? {}])));
      slots.forEach((slot) => {
        if (host && slot.slotId === slots[instrumentAt].slotId) unit?.setBypass(slot.bypass ?? 0);
        else if (!inserts.setBypass(slot.slotId, slot.bypass ?? 0)) heads.setBypass(dimension, slot.slotId, slot.bypass ?? 0);
      });
    } catch (error) { dispose(); throw error; }
  })();
  // Cleanup can cancel an in-flight compile before the host awaits it (React StrictMode).
  // Keep the original rejecting promise observable without an unhandled rejection.
  void ready.catch(() => {});
  const outputOf = (id: string) => inserts.outputOf(id) ?? (id === slots[instrumentAt]?.slotId ? unit?.output ?? heads.outputOf(dimension, id) : null);
  return {
    context, dimension, input: inserts.stage.input, output: inserts.stage.output, slots, definitions, ready,
    noteOn: (note) => { if (!disposed) heads.target(dimension)?.noteOn(note); },
    noteOff: (note) => { if (!disposed) heads.target(dimension)?.noteOff(note); },
    allNotesOff: () => heads.target(dimension)?.allNotesOff(),
    setParam: (id, key, value) => setParams({ [id]: { [key]: value } }),
    setParams,
    setBypass(id, bypass) {
      if (disposed) return;
      const slot = slots.find((slot) => slot.slotId === id);
      if (!slot) throw new Error(`unknown slot ${id}`);
      if (!Number.isFinite(bypass)) throw new Error('bypass must be finite');
      slot.bypass = Math.min(1, Math.max(0, bypass));
      if (host && id === slots[instrumentAt].slotId) unit?.setBypass(slot.bypass);
      else if (!inserts.setBypass(id, slot.bypass)) heads.setBypass(dimension, id, slot.bypass);
      changed();
    },
    target: () => heads.target(dimension),
    latentReading: () => heads.latentReading(dimension),
    setClip: (clip) => heads.setClip(dimension, clip),
    outputOf,
    spectrum: (id, frequencies) => { const node = outputOf(id); return node ? createSpectrumTap(context, node, frequencies) : null; },
    readings: (id, labels) => { const node = inserts.nodeOf(id); return node ? createReadingsTap(node, labels) : null; },
    time, tonality: () => tonality,
    setTonality(value) { if (!disposed) { tonality = value; heads.setTonality(value); changed(); } },
    updateTime: (jump = false) => musicalTime.update({ jump }),
    locks: () => unit?.locks() ?? {}, lfoBank: bank.view, subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, version: () => version, dispose,
  };
}
