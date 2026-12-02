/**
 * @file src/ui/react/engine/drivenKinds.ts
 * @description What the voice runs of each kind of mapping target the drivers meet (see
 * audio/modules/drivenTargets.ts): a slot of the chain, a visual slot, the Star's Main mix, another
 * body's axis. Each brings its range, how it reads, how a driven value is written and how
 * it lets go once nothing drives it; the engine context only lends it the voice's state.
 */
import { AXIS_KEYS, STAR_MIXER, TRANSPORT_SWITCHES, isOneOf, type DimensionId, type TransportSwitch } from '../../../rack';
import { BODY_AXIS_PARAM } from '../../../audio/modules/axisMapping';
import { findParam, type ModuleManifest } from '../../../audio/modules/schema';
import { isMixerSwitch, mixerParam } from '../../../audio/modules/starMixer';
import { slotKind, type DrivenKinds, type SlotHost } from '../../../audio/modules/drivenTargets';
import type { MixerValues } from '../../../audio/mainBus';
import { SCENE_CATALOG } from '../../../visual/scene/catalog';
import type { SceneSlot } from '../../../visual/scene/runtime';

/** What the kinds borrow from the voice. */
export interface DrivenKindsHost {
  slots: SlotHost;
  /** A visual slot as the voice runs it, with what the axes drive over it. */
  scene(dimensionId: string, slotId: string): SceneSlot | undefined;
  scenes(dimensionId: string): readonly SceneSlot[];
  /** The values the rack stores for a visual slot: what a knob goes back to once no axis drives it. */
  storedScene(dimensionId: string, slotId: string): SceneSlot['params'];
  writeScene(dimensionId: string, slotId: string, key: string, value: number): void;
  /** A visual slot's knob back to its module's default, where the rack stores none. */
  forgetScene(dimensionId: string, slotId: string, key: string): void;
  /** The Star's mixer as it runs (the stored values, with what its axes drive over them), and as stored. */
  mixer(): MixerValues;
  storedMixer(): MixerValues;
  writeMixer(values: Partial<MixerValues>, now: boolean): void;
  /** The Star's dimensions, and whether one is: its axes drive the mixer and the other bodies' axes. */
  starDimensions(): readonly string[];
  isStar(dimensionId: string): boolean;
  /** A Star axis turning an axis of the World or the Moon. */
  writeBodyAxis(body: 'world' | 'moon', dimensionId: DimensionId, axis: string, value: number): void;
  /** The voice's transport: whether each switch is on as it runs, and turning one on or off. */
  transport: {
    read(key: TransportSwitch): boolean;
    write(key: TransportSwitch, on: boolean): void;
  };
}

const OFF_ON = Object.freeze([0, 1] as const);
/** A mixer switch's two values, as it is stored. */
const MIXER_SWITCH = Object.freeze(['off', 'on'] as const);

export function createDrivenKinds(host: DrivenKindsHost): DrivenKinds {
  const { isStar } = host;
  return {
    slot: slotKind(host.slots),

    // A visual slot: its knobs map like a sound slot's. A toggle sets one too, so it reads back as it
    // runs (the module's default where nothing sets it).
    visual: {
      of(dimensionId, { slotId }) {
        const first = host.scene(dimensionId, slotId);
        if (!first) return undefined;
        const manifest = SCENE_CATALOG.get(first.moduleId)?.manifest as ModuleManifest | undefined;
        return {
          axis: (parameter) => {
            const param = findParam(manifest, parameter);
            return param ? { param } : undefined;
          },
          // Looked up on each read: the voice replaces its visual slots whenever the rack's change.
          read: (key) => host.scene(dimensionId, slotId)?.params[key] ?? findParam(manifest, key)?.default,
          write: (key, value) => host.writeScene(dimensionId, slotId, key, Number(value)),
        };
      },
      // A knob no axis drives any more gets the rack's value back.
      release(dimensionId, drives) {
        for (const scene of host.scenes(dimensionId)) {
          const stored = host.storedScene(dimensionId, scene.slotId);
          for (const key of Object.keys(scene.params)) {
            if (drives(dimensionId, scene.slotId, key) || scene.params[key] === stored[key]) continue;
            const value = stored[key];
            if (typeof value === 'number') host.writeScene(dimensionId, scene.slotId, key, value);
            else host.forgetScene(dimensionId, scene.slotId, key);
          }
        }
      },
    },

    // The Star's axes also reach what no slot holds: its mixer, and the World's and the Moon's axes.
    mixer: {
      of(dimensionId) {
        if (!isStar(dimensionId)) return undefined;
        return {
          axis: (parameter) => {
            const param = mixerParam(parameter);
            return param && { param };
          },
          // A body's Mute and Solo: Off / On switches a toggle flips (their panel value handed back).
          toggle: (parameter) => (isMixerSwitch(parameter) ? MIXER_SWITCH : null),
          read: (key) => host.mixer()[key as keyof MixerValues],
          // An axis writes many times a frame; a toggle sets it once, and is heard now.
          write: (key, value, via) => host.writeMixer({ [key]: isMixerSwitch(key) ? String(value) : Number(value) } as Partial<MixerValues>, via === 'toggle'),
        };
      },
      // A mixer value no Star axis drives any more gets its stored value back. The running mixer differs from
      // the stored one only while a Star axis holds a value (the voice writes it nowhere else), so every
      // value that differs and is driven by none has just been let go.
      release(dimensionId, drives) {
        if (!isStar(dimensionId)) return;
        const stored = host.storedMixer();
        const running = host.mixer();
        const stars = host.starDimensions();
        const released = (Object.keys(running) as (keyof MixerValues)[]).filter((key) =>
          running[key] !== stored[key] && !stars.some((id) => drives(id, STAR_MIXER, key)));
        if (released.length) host.writeMixer(Object.fromEntries(released.map((key) => [key, stored[key]])), true);
      },
    },

    // The deck's switches (play, loop, sync, warp): a toggle only, on any body's dimension. They run as
    // 0 / 1 like any other switch; the voice does the playing, and may refuse (warp without a tempo).
    transport: {
      of() {
        return {
          axis: () => undefined,
          // Live state a hand changes too: the toggle sets it both ways, with no panel value to hand back.
          mirror: true,
          toggle: (parameter) => (isOneOf(TRANSPORT_SWITCHES, parameter) ? OFF_ON : null),
          read: (key) => (isOneOf(TRANSPORT_SWITCHES, key) ? Number(host.transport.read(key)) : undefined),
          write: (key, value) => {
            if (isOneOf(TRANSPORT_SWITCHES, key)) host.transport.write(key, Number(value) >= 0.5);
          },
        };
      },
    },

    // Another body's axis has a life of its own (a hand, MIDI, the LFO): the Star writes it only when its
    // own axis moves, never on a compile. Nothing is given back: it stays where the Star's axis left it.
    bodyAxis: {
      of(dimensionId, { body, dimensionId: at }) {
        if (!isStar(dimensionId)) return undefined;
        return {
          axis: (parameter) => (isOneOf(AXIS_KEYS, parameter) ? { param: BODY_AXIS_PARAM, onMove: true } : undefined),
          write: (axis, value) => host.writeBodyAxis(body, at, axis, Number(value)),
        };
      },
    },
  };
}
