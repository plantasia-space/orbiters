/**
 * @file src/audio/dimensionStrip.ts
 * @description A World or Moon dimension's Channel as it sounds: plain Web Audio gains the engine
 * wires after the dimension's chain. In the World, between the chain (its deck channel) and its output
 * gain, the sends leaving for the Moon's inputs (`mainBus.moonInput`); in the Moon, after the chain's
 * stage, with a pan and no sends.
 *
 * ```
 * chain ─┬─→ Level ─┬─→ (Pan, the Moon) → solo gate ─┬─→ output (the rewire's fade, then the next stage or the body's sum)
 *        │          │                                └─→ direct (a soloed dimension heard past the stages after it)
 *        └─ pre ────┴─ post ─→ send gate ─┬─→ send I  ─→ Moon input I
 *                                         ├─→ send II ─→ Moon input II
 *                                         └─→ send III ─→ Moon input III
 * ```
 *
 * Level sits before the output gain on purpose: a rewire fades that gain out and back to 1, so Level
 * there would be reset by every routing change; here no rewire touches it, nor the sends. Pre/Post is a
 * glide between the two taps, never a rewire. The sends are built with the first one that leaves Off and
 * kept: a send turned Off glides shut and what the Moon holds rings out.
 *
 * Solo is the voice's (`soloGates`): it needs every dimension's switch and the routing, so the engine
 * works out each strip's gates and hands them over. Mute is the strip's own: it shuts every way out
 * (the output, the sends, the direct way) over whatever Solo leaves, so a muted dimension is silent,
 * soloed or not.
 *
 * Framework-free: plain Web Audio nodes, made by the context it is given.
 */
import { LEVEL_GLIDE_S, levelGain, panValue, type MainBusContext } from './mainBus';
import { DIMENSION_IDS } from '../rack/constants';
import type { ParamValues } from '../rack/types';
import { OFF_DB, sendKey } from './modules/audio-effects/channel/v1/manifest';

/** A strip's values as the module stores them (its manifest's keys: `level`, `solo`, `tap`, `sendI` …). */
export interface StripValues {
  level: number;
  /** −50 … 50; the Moon channel's (the World's has no pan). */
  pan: number;
  solo: boolean;
  /** Silent everywhere: its output and its sends. */
  mute: boolean;
  pre: boolean;
  /** dB per Moon dimension; the floor (−60) is Off. */
  sends: Record<string, number>;
}

const dbOf = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** The values a strip runs from the stored (sparse) ones. */
export function stripValues(params: ParamValues | null | undefined): StripValues {
  return {
    level: dbOf(params?.level, 0),
    pan: dbOf(params?.pan, 0),
    solo: params?.solo === 'on',
    mute: params?.mute === 'on',
    pre: params?.tap === 'pre',
    sends: Object.fromEntries(DIMENSION_IDS.map((dimension) => [dimension, dbOf(params?.[sendKey(dimension)], OFF_DB)])),
  };
}

/** What Solo leaves of a dimension: its output, its sends, and its direct way out. Each 0 or 1. */
export interface SoloGates {
  out: number;
  send: number;
  direct: number;
}

export const OPEN_GATES: Readonly<SoloGates> = Object.freeze({ out: 1, send: 1, direct: 0 });

/**
 * Each routed dimension's gates under Solo (DIMENSION_UTILITY.md, "How it sounds"). With none soloed,
 * all open. Else the body (the World, or the Moon) plays only the soloed dimensions, with their sends: one heard is soloed with
 * no soloed dimension after it; one before a heard one feeds it (its output passes, its sends only when
 * it is soloed too); the rest are silent. A heard dimension before the last stage leaves by its direct
 * way, the stages after it being silent. Every dimension soloed sounds as none soloed. `stages` are
 * the routed (switched-on) dimensions: a Solo elsewhere counts for nothing.
 */
export function soloGates(stages: readonly (readonly string[])[], soloed: (id: string) => boolean): Map<string, SoloGates> {
  const out = new Map<string, SoloGates>();
  const all = stages.flat();
  const on = all.filter(soloed);
  if (!on.length || on.length === all.length) {
    all.forEach((id) => out.set(id, OPEN_GATES));
    return out;
  }
  const stageOf = (id: string) => stages.findIndex((stage) => stage.includes(id));
  const heard = on.filter((id) => !on.some((other) => stageOf(other) > stageOf(id)));
  const last = stages.length - 1;
  for (const id of all) {
    const isSolo = soloed(id);
    if (heard.includes(id)) out.set(id, { out: 1, send: 1, direct: stageOf(id) < last ? 1 : 0 });
    else if (heard.some((h) => stageOf(h) > stageOf(id))) out.set(id, { out: 1, send: isSolo ? 1 : 0, direct: 0 });
    else out.set(id, { out: 0, send: 0, direct: 0 });
  }
  return out;
}

/**
 * The strip of one dimension, wired between `from` (the chain's last fixed node) and `to` (its output
 * gain) in place of their direct edge. `pan`: the Moon channel's, a panner after Level.
 */
export function createDimensionStrip(context: MainBusContext, { from, to, pan = false }: { from: AudioNode; to: AudioNode; pan?: boolean }) {
  const level = context.createGain();
  const panner = pan ? context.createStereoPanner() : null;
  const gate = context.createGain();
  try { from.disconnect(to); } catch { /* not connected */ }
  from.connect(level);
  if (panner) {
    level.connect(panner);
    panner.connect(gate);
  } else level.connect(gate);
  gate.connect(to);

  let values = stripValues(null);
  let gates: SoloGates = OPEN_GATES;
  /** Where each Moon dimension's send goes in; null before the voice has a main bus. */
  let moonInput: ((dimension: string) => AudioNode) | null = null;
  /** The sends' part, built with the first send that leaves Off. */
  let sends: { pre: GainNode; post: GainNode; gate: GainNode; byDimension: Map<string, GainNode> } | null = null;
  let direct: { gain: GainNode; target: AudioNode | null } | null = null;
  let directTarget: AudioNode | null = null;

  const glide = (param: AudioParam, value: number) => {
    const at = context.currentTime;
    param.cancelScheduledValues?.(at);
    if (context.state !== 'running') {
      param.value = value;
      return;
    }
    param.setValueAtTime(param.value, at);
    param.linearRampToValueAtTime(value, at + LEVEL_GLIDE_S);
  };

  /** A send's gain node, linked to its Moon input once there is one. */
  function sendNode(dimension: string): GainNode {
    if (!sends) {
      sends = { pre: context.createGain(), post: context.createGain(), gate: context.createGain(), byDimension: new Map() };
      from.connect(sends.pre);
      level.connect(sends.post);
      sends.pre.connect(sends.gate);
      sends.post.connect(sends.gate);
      sends.pre.gain.value = values.pre ? 1 : 0;
      sends.post.gain.value = values.pre ? 0 : 1;
      sends.gate.gain.value = values.mute ? 0 : gates.send;
    }
    let node = sends.byDimension.get(dimension);
    if (!node) {
      node = context.createGain();
      node.gain.value = 0;
      sends.gate.connect(node);
      if (moonInput) node.connect(moonInput(dimension));
      sends.byDimension.set(dimension, node);
    }
    return node;
  }

  function applySends() {
    for (const [dimension, db] of Object.entries(values.sends)) {
      const gain = levelGain(db);
      const node = gain > 0 ? sendNode(dimension) : sends?.byDimension.get(dimension);
      if (node) glide(node.gain, gain);
    }
    if (!sends) return;
    glide(sends.pre.gain, values.pre ? 1 : 0);
    glide(sends.post.gain, values.pre ? 0 : 1);
  }

  function applyDirect() {
    if (!direct && !gates.direct) return;
    if (!direct) {
      direct = { gain: context.createGain(), target: null };
      direct.gain.gain.value = 0;
      gate.connect(direct.gain);
    }
    if (direct.target !== directTarget) {
      try { direct.gain.disconnect(); } catch { /* not connected */ }
      if (directTarget) direct.gain.connect(directTarget);
      direct.target = directTarget;
    }
    glide(direct.gain.gain, gates.direct);
  }

  /** Solo's gates under Mute: muted, every way out shuts. */
  function applyGates() {
    const open = values.mute ? 0 : 1;
    glide(gate.gain, gates.out * open);
    if (sends) glide(sends.gate.gain, gates.send * open);
    applyDirect();
  }

  glide(level.gain, levelGain(values.level));
  if (panner) glide(panner.pan, panValue(values.pan));

  return {
    /** The node after Level, where a meter reads what the dimension leaves at (before Solo's gate). */
    levelNode: level,
    /** The node after Solo's and Mute's gate: what leaves the Channel (the meter after it in the rack). */
    outNode: gate,
    /** The stored values, all at once (a chain handed again): each glides. */
    setValues(params: ParamValues | null | undefined) {
      values = stripValues(params);
      glide(level.gain, levelGain(values.level));
      if (panner) glide(panner.pan, panValue(values.pan));
      applySends();
      applyGates();
    },
    /** One value moved (the panel, an axis, a toggle). */
    setParam(key: string, value: number | string) {
      if (key === 'level' && typeof value === 'number') {
        values = { ...values, level: value };
        glide(level.gain, levelGain(value));
      } else if (key === 'pan' && typeof value === 'number') {
        values = { ...values, pan: value };
        if (panner) glide(panner.pan, panValue(value));
      } else if (key === 'solo') values = { ...values, solo: value === 'on' };
      else if (key === 'mute') {
        values = { ...values, mute: value === 'on' };
        applyGates();
      }
      else if (key === 'tap') {
        values = { ...values, pre: value === 'pre' };
        applySends();
      } else if (key.startsWith('send') && typeof value === 'number' && key.slice(4) in values.sends) {
        values = { ...values, sends: { ...values.sends, [key.slice(4)]: value } };
        applySends();
      }
    },
    /** Its Solo switch, for the voice's `soloGates`. */
    soloed: () => values.solo,
    /** What Solo leaves of it, from the voice's `soloGates`. */
    setGates(next: SoloGates) {
      gates = next;
      applyGates();
    },
    /** Where a heard dimension leaves when the stages after it are silent: its body's sum. */
    setDirectTarget(target: AudioNode | null) {
      directTarget = target;
      if (direct) applyDirect();
    },
    /** Where its sends go in (`mainBus.moonInput`), once the voice has a main bus. */
    setMoonInputs(next: ((dimension: string) => AudioNode) | null) {
      moonInput = next;
      sends?.byDimension.forEach((node, dimension) => {
        try { node.disconnect(); } catch { /* not connected */ }
        if (next) node.connect(next(dimension));
      });
    },
    dispose() {
      for (const node of [level, panner, gate, sends?.pre, sends?.post, sends?.gate, ...(sends?.byDimension.values() ?? []), direct?.gain]) {
        try { node?.disconnect(); } catch { /* not connected */ }
      }
      try { from.disconnect(level); } catch { /* not connected */ }
      if (sends) try { from.disconnect(sends.pre); } catch { /* not connected */ }
    },
  };
}

export type DimensionStrip = ReturnType<typeof createDimensionStrip>;

/**
 * Solo for one body (the World's or the Moon's): each routed strip's gates from `soloGates`, a heard
 * one before the last stage leaving by its direct way into `target` (the body's sum). A strip no stage
 * holds is open. Returns whether a routed strip is soloed, for the mixer (`mainBus.setChannelSolo`).
 */
export function gateStrips(stages: readonly (readonly string[])[], strips: ReadonlyMap<string, DimensionStrip>, target: AudioNode | null): boolean {
  const soloed = (id: string) => !!strips.get(id)?.soloed();
  const gates = soloGates(stages, soloed);
  strips.forEach((strip, id) => {
    strip.setDirectTarget(target);
    strip.setGates(gates.get(id) ?? OPEN_GATES);
  });
  return stages.flat().some(soloed);
}
