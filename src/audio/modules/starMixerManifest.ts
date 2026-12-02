/**
 * @file src/audio/modules/starMixerManifest.ts
 * @description The Main mix's parameters, shaped as a module's manifest (`starMixer.ts` says why): each
 * body's level, Solo and Mute. Its own file so the Main mix's screen reads it without importing the
 * definition that names the screen.
 */
import { MIXER_DEFAULTS, MIXER_FLOOR_DB } from '../mainBus';
import { STAR_MIXER, type StarMixerSwitch } from '../../rack/constants';
import type { ModuleDefinition, NumberParam } from './schema';

const level = (key: 'worldLevel' | 'moonLevel', caption: string, description: string): NumberParam => ({
  key, caption, unit: 'dB', type: 'float',
  min: MIXER_FLOOR_DB, max: 6, default: MIXER_DEFAULTS[key], step: 0.5, precision: 1,
  curve: 'lin', display: 'db', reactivity: 'live',
  mapping: { min: MIXER_FLOOR_DB, equilibrium: MIXER_DEFAULTS[key], max: 0 },
  description,
});

/** The mixer's parameters, by stored key (`STAR_MIXER_PARAMS`). */
const PARAMS = {
  worldLevel: level('worldLevel', 'World', "Level of all the World's dimensions together into the mix. The floor is off."),
  moonLevel: level('moonLevel', 'Moon', "Level of all the Moon's dimensions together (its return) into the mix. The floor is off."),
} satisfies Record<string, NumberParam>;

/** A body's Mute and Solo: Off / On switches, the rails' hexagons under its level. */
const switchParam = (key: StarMixerSwitch, caption: string, description: string) => ({
  key, caption, type: 'enum' as const, default: 'off', reactivity: 'live' as const, description,
});
const SWITCHES = [
  switchParam('worldSolo', 'World solo', "Plays only the World into the mix (the Moon's return is silent). Both soloed sound as neither."),
  switchParam('worldMute', 'World mute', "Silences all the World's dimensions in the mix. Mute wins over Solo."),
  switchParam('moonSolo', 'Moon solo', "Plays only the Moon's return into the mix (the World is silent). Both soloed sound as neither."),
  switchParam('moonMute', 'Moon mute', "Silences the Moon's return in the mix. Mute wins over Solo."),
];
const switchSet = (param: StarMixerSwitch, text: string, caption: string) => ({
  param, toggle: true, enable: true,
  options: [{ value: 'off', text, caption: `${caption} · off` }, { value: 'on', text, caption: `${caption} · on` }],
});

/** The mixer's manifest: the panel's Levels group, each body's column in a channel strip's order. */
export const MAIN_MIX_MANIFEST = {
  id: STAR_MIXER,
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Main mix',
  label: null,
  groups: [{
    id: 'levels', caption: 'Levels',
    // Each body's column in a channel strip's order, as the screen's lanes draw it: S (Solo) over M (Mute), then its level.
    columns: [['worldSolo', 'worldMute', 'worldLevel'], ['moonSolo', 'moonMute', 'moonLevel']],
    enums: [
      switchSet('worldSolo', 'S', 'World solo'), switchSet('worldMute', 'M', 'World mute'),
      switchSet('moonSolo', 'S', 'Moon solo'), switchSet('moonMute', 'M', 'Moon mute'),
    ],
    params: [PARAMS.worldLevel, PARAMS.moonLevel, ...SWITCHES],
  }],
  scene: null,
  wetExport: false,
  render: 'faust',
  dsp: { file: '', controls: {} },
} as unknown as ModuleDefinition['manifest'];
