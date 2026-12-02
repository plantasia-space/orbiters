/**
 * @file src/audio/modules/starMixer.ts
 * @description The Main mix as the Studio shows and maps it: the "Main mix" panel, the Star's inputs,
 * the World's level and the Moon's (each the group of its body's dimensions), with each parameter's range, so a
 * Star axis mapped to `mixer` fits its values the way a module's are fitted.
 *
 * It reads like a module definition so the drawer draws it with the same panel (`modulePanelProps`)
 * and the axes resolve its parameters the same way, but it is not a module: no slot holds it, it is
 * never in the catalog and never runs as a unit. The engine runs it (`src/audio/mainBus.ts`), from
 * the Orbiter's `mixer.params` (sparse; absent = the default here, which is `MIXER_DEFAULTS`); it is
 * there with or without a Star.
 *
 * The World's and the Moon's axes are not here: a Star dimension shows them in its Body axes module
 * (`audio-effects/bodyAxes`).
 */
import { MIXER_DEFAULTS } from '../mainBus';
import { STAR_MIXER, STAR_MIXER_SWITCHES, isOneOf, type StarMixerSwitch } from '../../rack/constants';
import { mainMixScreen } from './starMixerScreen';
import { MAIN_MIX_MANIFEST } from './starMixerManifest';
import { findParam, isNumberParam, type ModuleDefinition, type NumberParam, type ParamValues } from './schema';

/** The mixer, shaped as a definition for the panel and the axes (see the file note). */
export const STAR_MIXER_DEFINITION = Object.freeze({
  id: STAR_MIXER,
  version: '1.0.0',
  kind: 'effect',
  manifest: MAIN_MIX_MANIFEST,
  // Its signal flow at the left, as the Channel's: World and Moon through their levels into Σ.
  screen: mainMixScreen,
  picture: true,
}) as unknown as ModuleDefinition;

/** A mixer parameter's range, for an axis mapped to `mixer`; undefined for a key it doesn't have. */
export const mixerParam = (key: string): NumberParam | undefined => {
  const param = findParam(STAR_MIXER_DEFINITION.manifest, key);
  return isNumberParam(param) ? param : undefined;
};

/** Whether a mixer key is one of its switches (a body's Mute or Solo), which a toggle flips. */
export const isMixerSwitch = (key: string): key is StarMixerSwitch => isOneOf(STAR_MIXER_SWITCHES, key);

/**
 * Why a value can't be one of the mixer's (a level outside its range, a switch not off / on), or null
 * when it can: the one check the Studio's rack and play's running mix both make.
 */
export function mixerValueRefusal(key: string, value: unknown): 'unknownParameter' | 'outOfRange' | null {
  if (isMixerSwitch(key)) return value === 'off' || value === 'on' ? null : 'outOfRange';
  const param = mixerParam(key);
  if (!param) return 'unknownParameter';
  return typeof value === 'number' && Number.isFinite(value) && value >= param.min && value <= param.max ? null : 'outOfRange';
}

/** The mixer's values as the panel shows them: stored ones over the defaults. */
export const mixerPanelValues = (params: ParamValues | null | undefined): ParamValues => ({ ...MIXER_DEFAULTS, ...(params ?? {}) });
