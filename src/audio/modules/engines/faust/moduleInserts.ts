/**
 * A module chain as running units: one compiled node per slot, in chain order.
 *
 * The edit runtime does not build voices from the rack description yet, so a dimension's effect
 * slots run as inserts in its stage of the audio graph (`AudioEngineAdapter#setDimensionInserts`).
 * This owns those nodes: builds one per slot from the module's committed artifact, keeps it while
 * the slot stays in the chain, writes each value to it by manifest key, and disposes it when the
 * slot goes. Values go to the unit as targets; the .dsp smooths them (MDS §1).
 *
 * Every unit sits inside the slot's bypass: a dry/wet crossfade around it, the same for every
 * module and never part of its .dsp. `bypass` runs 0 (processing) to 1 (fully dry); a change fades
 * linearly over BYPASS_FADE_S, so it never clicks and lands exactly on its end (at 0 the wet path
 * is x1 and the dry path x0, so a processing slot is untouched by its bypass). A bypassed module
 * keeps running: the chain, its cost and its latency don't change while playing.
 *
 * A structural parameter (a filter's slope, a mode) changes the DSP's shape, and switched under the
 * signal it clicks. While the context runs, a structural write rides the same bypass: the slot fades
 * to dry, the value lands the moment it is dry, and the slot fades back to where its bypass was. It
 * is all scheduled on the audio clock, so nobody has to refuse the change while playing.
 *
 * The whole chain is one stage (`stage`), spliced into the dimension once, with the same dry/wet
 * crossfade around it. A change of the chain's shape (a module added, removed, replaced or moved)
 * never reconnects it under the signal: while the context runs, the stage fades to dry, the units
 * are rewired while silent, and it fades back (SWAP_FADE_S each way). The dry path carries the
 * dimension through the swap, so it never drops out and transport never stops. (Two chains can't
 * crossfade side by side: a kept unit can't sit in both, and a reorder would loop it into itself.)
 */
import {
  contextValue, findParam, enumOptions, listParams, isFaustDefinition,
  type FaustModuleDefinition, type ModuleDefinition, type ModuleManifest, type ParamValue, type ParamValues, type Placement,
} from '../../schema';
import {
  registerFaustModules, createFaustNode, getFaustParam, disposeFaustNode, type FaustContext,
} from './faustHost';
import type { MusicalTimeFeed } from './musicalTimeFeed';
import { heardValue, lfoInputDefaults, dimensionPlace, type LfoPlace } from '../../sections';
import { dimensionCount } from '../../../../input/lfoBankModel';


/** A chain slot as the inserts run it. `bypass` runs 0 (processing) to 1 (fully dry). */
export interface InsertSlot {
  slotId: string;
  moduleId: string;
  params?: ParamValues;
  bypass?: number;
}

/** One running slot: its unit and the bypass crossfade around it. */
interface Unit {
  node: AudioWorkletNode;
  definition: FaustModuleDefinition;
  input: GainNode;
  output: GainNode;
  wet: GainNode;
  dry: GainNode;
  bypass: number;
  /** When a structural switch in flight reaches dry (context time); later ones land with it. */
  switching?: number;
  /** Stops feeding it the transport. */
  detachTime: () => void;
  /** Its LFO inputs as stored: heard as the LFO each reads where the chain sits (`heardValue`), again when that changes. */
  inputs: Map<string, ParamValue>;
}

export interface ModuleInserts {
  /** The chain as one stage, the same for this chain's whole life: what the dimension splices in. */
  readonly stage: { input: AudioNode; output: AudioNode };
  sync(slots: readonly InsertSlot[]): Promise<boolean>;
  setBypass(slotId: string, bypass: number): boolean;
  setParam(slotId: string, key: string, value: ParamValue): boolean;
  /**
   * Where the chain sits (MODULE_DESIGN_STANDARD.md §3): every unit's context controls follow it,
   * now and for units built later. The engine calls it whenever the placement can have changed.
   */
  setPlacement(placement: Placement): void;
  /** How many dimensions exist (the body with the most): an LFO input of one that doesn't is heard as the slot's place's LFO. */
  setLfoDimensions(dimensions: number): void;
  /** The slot's output (after its bypass crossfade), for a probe such as a spectrum; null when it runs nothing. */
  outputOf(slotId: string): AudioNode | null;
  /** The slot's processed path (its unit after the bypass's wet gain): silent when bypassed. Null when it runs nothing. */
  wetOf(slotId: string): AudioNode | null;
  /** The slot's unit, for what it reports (its readings); null when it runs nothing. */
  nodeOf(slotId: string): AudioWorkletNode | null;
  dispose(): void;
}

/** What a .dsp control receives for a stored value: an enum holds its option's index (MDS §4). */
export function controlValue(manifest: ModuleManifest, key: string, value: ParamValue): ParamValue {
  if (findParam(manifest, key)?.type !== 'enum') return value;
  return enumOptions(manifest, key).findIndex((option) => option.value === value);
}

/** Write one stored value to a running unit, at `time` on its context. */
export function writeModuleParam(
  node: AudioWorkletNode,
  definition: FaustModuleDefinition,
  key: string,
  value: ParamValue,
  time: number,
): boolean {
  const control = definition.manifest.dsp.controls[key];
  if (control === undefined) return false;
  const param = getFaustParam(node, `/${definition.dsp.dspName}/${control}`);
  if (!param) return false;
  // A switch reaches its control as 0 / 1, as it always has through AudioParam.
  param.setValueAtTime(Number(controlValue(definition.manifest, key, value)), time);
  return true;
}

/** How long a bypass change takes, in seconds. */
export const BYPASS_FADE_S = 0.02;

/** How long a chain swap fades each way (to dry before the rewire, back after it), in seconds. */
export const SWAP_FADE_S = BYPASS_FADE_S;

const clamp01 = (value: unknown): number => Math.min(1, Math.max(0, Number(value) || 0));

export function createModuleInserts({ context, resolve, musicalTime = null }: {
  context: FaustContext;
  resolve: (moduleId: string) => ModuleDefinition | null | undefined;
  /** The voice's transport, for units whose DSP reads it (`ps_time.lib`). */
  musicalTime?: MusicalTimeFeed | null;
}): ModuleInserts {
  /** The running chain, by slot id: what values and bypass go to. */
  let units = new Map<string, Unit>();
  /** The units wired into the stage, in order. */
  let wired: Unit[] = [];
  /** Units built by a sync a newer one overtook: reused by slot id, disposed if the chain lands without them. */
  const spare = new Map<string, Unit>();
  /** True from a swap's fade to dry until its fade back is scheduled. */
  let held = false;
  /** Where the chain sits: what its units' context controls read. Null until the engine says. */
  let placement: Placement | null = null;
  /** How many dimensions exist (the body with the most; all until the engine says). */
  let lfoDimensions = dimensionCount(null);
  let generation = 0;
  let disposed = false;

  const now = (): number => context.currentTime;
  // A stopped or suspended context plays nothing: a swap there needs no fade (and its clock would not move).
  const running = (): boolean => context.state === 'running';

  /**
   * Hold `param` at the value it has right now and drop what was scheduled after: a fade cut short
   * goes on from where it was, never from one of its ends. (Cancelling alone can snap a ramp in
   * flight back to where it started, so the value is read first where the hold is not native.)
   */
  function holdNow(param: AudioParam, at: number): void {
    const current = param.value;
    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(at);
      return;
    }
    param.cancelScheduledValues(at);
    param.setValueAtTime(current, at);
  }

  /** Ramp `gain` linearly from where it is now to `target`: a linear ramp ends exactly on it. */
  function ramp(gain: GainNode, target: number, seconds: number, fade: boolean): void {
    const at = now();
    if (!fade) {
      gain.gain.cancelScheduledValues(at);
      gain.gain.setValueAtTime(target, at);
      return;
    }
    holdNow(gain.gain, at);
    gain.gain.linearRampToValueAtTime(target, at + seconds);
  }

  /** A dry/wet crossfade: input → wet path → wet → output, input → dry → output. */
  function crossfade(): { input: GainNode; output: GainNode; wet: GainNode; dry: GainNode } {
    const [input, wet, dry, output] = [0, 1, 2, 3].map(() => context.createGain());
    wet.gain.value = 1;
    dry.gain.value = 0;
    wet.connect(output);
    input.connect(dry);
    dry.connect(output);
    return { input, output, wet, dry };
  }

  const stage = crossfade();
  stage.input.connect(stage.wet);

  /** The unit inside its bypass crossfade: input → node → wet → output, input → dry → output. */
  function build(definition: FaustModuleDefinition): Unit {
    const node = createFaustNode(context, definition.dsp, { musicalTime: musicalTime?.current(), lfoBank: musicalTime?.lfoBank() });
    const detachTime = musicalTime?.attach(node, definition.dsp.dspMeta) ?? (() => {});
    const unit = { ...crossfade(), node, definition, bypass: 0, detachTime, inputs: new Map<string, ParamValue>() };
    unit.input.connect(node);
    node.connect(unit.wet);
    return unit;
  }

  function destroy(unit: Unit): void {
    unit.detachTime();
    disposeFaustNode(unit.node);
    for (const gain of [unit.input, unit.wet, unit.dry, unit.output]) {
      try { gain.disconnect(); } catch { /* already detached */ }
    }
  }

  function applyBypass(unit: Unit, value: unknown, fade: boolean): void {
    const bypass = clamp01(value);
    if (bypass === unit.bypass) return;
    unit.bypass = bypass;
    const switching = unit.switching;
    if (switching !== undefined && now() < switching) {
      // A structural switch is on its way to dry: let it get there, and come back to the new bypass.
      for (const [gain, back] of [[unit.wet, 1 - bypass], [unit.dry, bypass]] as const) {
        gain.gain.cancelScheduledValues(switching + BYPASS_FADE_S / 2);
        gain.gain.linearRampToValueAtTime(back, switching + BYPASS_FADE_S);
      }
      return;
    }
    ramp(unit.wet, 1 - bypass, BYPASS_FADE_S, fade);
    ramp(unit.dry, bypass, BYPASS_FADE_S, fade);
  }

  /** Fade the whole chain to dry (`true`) or back to its units. */
  function hold(dry: boolean, fade: boolean): void {
    held = dry;
    ramp(stage.wet, dry ? 0 : 1, SWAP_FADE_S, fade);
    ramp(stage.dry, dry ? 1 : 0, SWAP_FADE_S, fade);
  }

  /** Resolves once the context clock has passed `until` (or stopped moving: then nothing plays). */
  async function reach(until: number): Promise<void> {
    let last = -Infinity;
    for (let at = now(); at < until && at > last; last = at, at = now()) {
      await new Promise((done) => setTimeout(done, Math.ceil((until - at) * 1000) + 1));
    }
  }

  /**
   * Wire `next` between the stage's ends in place of what runs now. Only the chain's own edges
   * change: a unit's insides stay wired, and so do probes hung off its output (a meter, a spectrum),
   * which a bare disconnect() would cut.
   */
  function rewire(next: Unit[]): void {
    const edge = (from: AudioNode, to: AudioNode, connect: boolean) => {
      try {
        if (connect) from.connect(to);
        else from.disconnect(to);
      } catch { /* already detached */ }
    };
    const walk = (chain: Unit[], connect: boolean) => {
      let from: AudioNode = stage.input;
      for (const unit of chain) {
        edge(from, unit.input, connect);
        from = unit.output;
      }
      edge(from, stage.wet, connect);
    };
    walk(wired, false);
    walk(next, true);
    wired = next;
  }

  /** A unit's context controls, from where the chain sits (they glide in the .dsp: no fade here). */
  function writeContext(unit: Unit): void {
    if (!placement) return;
    for (const control of unit.definition.manifest.context ?? []) {
      getFaustParam(unit.node, `/${unit.definition.dsp.dspName}/${control.key}`)?.setValueAtTime(contextValue(control, placement), now());
    }
  }

  /** Where the chain reads the LFO bank from: its dimension, and the dimensions that exist. */
  const lfoPlace = (): LfoPlace => ({ dimensions: lfoDimensions, place: dimensionPlace(placement?.dimension) });

  /** A value as the unit hears it: an LFO input is kept as stored and sent as the LFO it reads here. */
  function heard(unit: Unit, key: string, value: ParamValue): ParamValue {
    if (!lfoInputDefaults(unit.definition.manifest).has(key)) return value;
    unit.inputs.set(key, value);
    return heardValue(unit.definition.manifest, key, value, lfoPlace());
  }

  /** Every LFO input again, as read where the chain sits now. */
  function writeInputs(unit: Unit): void {
    for (const [key, value] of unit.inputs) writeModuleParam(unit.node, unit.definition, key, heard(unit, key, value), now());
  }

  function writeAll(unit: Unit, params: ParamValues | undefined): void {
    writeContext(unit);
    const at = now();
    // A structural switch still on its way to dry: its values land there, not while the unit is heard.
    const switching = unit.switching !== undefined && unit.switching > at ? unit.switching : null;
    for (const { param } of listParams(unit.definition.manifest)) {
      const when = switching !== null && param.reactivity === 'structural' ? switching : at;
      writeModuleParam(unit.node, unit.definition, param.key, heard(unit, param.key, params?.[param.key] ?? param.default), when);
    }
  }

  /** A sync failed: the chain that runs stays, and nothing an overtaken sync built waits for it any more. */
  function dropSpares(): void {
    const runningUnits = new Set(units.values());
    for (const unit of spare.values()) if (!runningUnits.has(unit)) destroy(unit);
    spare.clear();
  }

  /**
   * Bring the running chain in line with `slots` (a chain's effect slots, in order). A slot whose id
   * and module are unchanged keeps its running unit; a new or changed one builds. When the chain's
   * shape changes, the stage fades to dry, is rewired, and fades back (see above); the units that
   * left the chain are disposed once it is wired past them. Resolves to true once `slots` run, false
   * when a newer sync overtook this one. A slot whose module is unknown here runs nothing and is
   * skipped. If a unit fails to build, the units this call built are disposed, the running chain is
   * left as it was, and the call rejects.
   */
  async function sync(slots: readonly InsertSlot[]): Promise<boolean> {
    const mine = ++generation;
    const current = () => mine === generation && !disposed;
    const wanted = slots
      .map((slot) => ({ slot, definition: resolve(slot.moduleId) }))
      .filter((entry): entry is { slot: InsertSlot; definition: FaustModuleDefinition } =>
        entry.definition?.kind === 'effect' && isFaustDefinition(entry.definition));
    try {
      await registerFaustModules(context, [...new Set(wanted.map((entry) => entry.definition.dsp))]);
    } catch (error) {
      // An overtaken swap may have left the stage dry: the chain that still runs comes back.
      if (current()) {
        dropSpares();
        if (held) hold(false, running());
      }
      throw error;
    }
    if (!current()) return false;

    const built: Unit[] = [];
    let next: Array<[InsertSlot, Unit]>;
    try {
      next = wanted.map(({ slot, definition }): [InsertSlot, Unit] => {
        const kept = units.get(slot.slotId) ?? spare.get(slot.slotId);
        if (kept?.definition === definition) return [slot, kept];
        const unit = build(definition);
        built.push(unit);
        return [slot, unit];
      });
    } catch (error) {
      built.forEach(destroy);
      dropSpares();
      if (held) hold(false, running());
      throw error;
    }
    const order = next.map(([, unit]) => unit);
    // Until this chain lands, what it built waits here: a newer sync may take it over.
    for (const [slot, unit] of next) {
      if (!built.includes(unit)) continue;
      // A unit an overtaken sync built for this slot, for another module: it will never run.
      const displaced = spare.get(slot.slotId);
      if (displaced && displaced !== unit) destroy(displaced);
      spare.set(slot.slotId, unit);
    }

    const reshaped = held || order.length !== wired.length || order.some((unit, i) => unit !== wired[i]);
    const fade = reshaped && running();
    if (fade) {
      hold(true, true);
      await reach(now() + SWAP_FADE_S);
      if (!current()) return false;
    }

    const previous = units;
    units = new Map(next.map(([slot, unit]) => [slot.slotId, unit]));
    if (reshaped) rewire(order);
    const left = new Set([...previous.values(), ...spare.values()].filter((unit) => !order.includes(unit)));
    spare.clear();
    left.forEach(destroy);
    for (const [slot, unit] of next) {
      // Written now, not at build: a value moved during the fade lands too (slots are replaced in place).
      writeAll(unit, slot.params);
      // A new unit starts where its slot is; a kept one fades like any other change.
      applyBypass(unit, slot.bypass ?? 0, [...previous.values()].includes(unit));
    }
    if (reshaped) hold(false, fade);
    return true;
  }

  return Object.freeze({
    stage: { input: stage.input, output: stage.output },
    sync,
    /** Fade a running slot toward `bypass` (0 processing … 1 dry); false when it runs nothing. */
    setBypass(slotId: string, bypass: number) {
      const unit = units.get(slotId);
      if (!unit) return false;
      applyBypass(unit, bypass, true);
      return true;
    },
    /**
     * Write one value to a running slot; false when that slot runs nothing. A structural one, while
     * the context runs, lands through the slot's bypass (see above).
     */
    setParam(slotId: string, key: string, value: ParamValue) {
      const unit = units.get(slotId);
      if (!unit) return false;
      value = heard(unit, key, value);
      const structural = findParam(unit.definition.manifest, key)?.reactivity === 'structural';
      // Fully bypassed, nothing of the unit is heard: no fade needed.
      if (!structural || !running() || unit.bypass >= 1) return writeModuleParam(unit.node, unit.definition, key, value, now());
      const at = now();
      // One switch at a time per unit: a second one before the first is dry lands with it (the
      // later write at the same time wins), so nothing switches while the unit is heard.
      if (unit.switching !== undefined && at < unit.switching) {
        return writeModuleParam(unit.node, unit.definition, key, value, unit.switching);
      }
      const dry = at + BYPASS_FADE_S;
      if (!writeModuleParam(unit.node, unit.definition, key, value, dry)) return false;
      unit.switching = dry;
      for (const [gain, back] of [[unit.wet, 1 - unit.bypass], [unit.dry, unit.bypass]] as const) {
        holdNow(gain.gain, at);
        gain.gain.linearRampToValueAtTime(gain === unit.wet ? 0 : 1, dry);
        gain.gain.linearRampToValueAtTime(back, dry + BYPASS_FADE_S);
      }
      return true;
    },
    setPlacement(next: Placement) {
      const moved = dimensionPlace(next.dimension) !== dimensionPlace(placement?.dimension);
      placement = next;
      units.forEach((unit) => {
        writeContext(unit);
        if (moved) writeInputs(unit);
      });
    },
    setLfoDimensions(dimensions: number) {
      const next = dimensionCount(dimensions);
      if (next === lfoDimensions) return;
      lfoDimensions = next;
      units.forEach(writeInputs);
    },
    outputOf(slotId: string) {
      return units.get(slotId)?.output ?? null;
    },
    wetOf(slotId: string) {
      return units.get(slotId)?.wet ?? null;
    },
    nodeOf(slotId: string) {
      return units.get(slotId)?.node ?? null;
    },
    dispose() {
      generation += 1;
      disposed = true;
      for (const unit of new Set([...units.values(), ...spare.values()])) destroy(unit);
      units.clear();
      spare.clear();
      wired = [];
      for (const gain of [stage.input, stage.wet, stage.dry, stage.output]) {
        try { gain.disconnect(); } catch { /* already detached */ }
      }
    },
  });
}
