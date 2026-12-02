/**
 * What the Bitcrusher's screen draws: the `ModuleScreen` props for a set of parameter values
 * (plantasia.space-design/react/module-components).
 *
 * The drawing is a JS mirror of `bitcrusher.dsp` run over one cycle of a test sine. The `.dsp` is
 * the only source of truth for sound (MDS §1), so the mirror is pinned to the compiled unit by
 * `tests/audio/modules/bitcrusher/screen.test.ts`: change one without the other and it fails.
 * The mirror is the settled state (smoothers at their targets).
 */
import type { ModuleScreenLayer, ModuleScreenProps } from 'plantasia.space-design/react/module-components';
import { MODULE_MANIFEST } from './manifest';
import { enumOptions, findParam, type ModuleScreenOptions, type NumberParam, type ParamValues } from '../../../schema';

export type ClipMode = 'fold' | 'clip' | 'wrap';
/** The stored values the screen reads; the mode is its option value. */
export interface BitcrusherValues {
  mode: ClipMode;
  clipLevel: number;
  drive: number;
  resolution: number;
  downsample: number;
  mix: number;
  trim: number;
}

/** Points in the drawn cycle; the sine spans them exactly once. */
export const SCREEN_POINTS = 192;
/** Peak of the drawn test sine: below full scale, so the clip level reads against it. */
export const SCREEN_PEAK = 0.8;

const dbToGain = (db: number): number => 10 ** (db / 20);
const posmod = (p: number, x: number): number => x - p * Math.floor(x / p);

/** One sample through the shaper, exactly as `shape(x)` in the .dsp. */
function shape(x: number, mode: string, t: number, engaged: boolean): number {
  if (!engaged || Math.abs(x) <= t) return x;
  if (mode === 'fold') return Math.abs(posmod(4 * t, x - t) - 2 * t) - t;
  if (mode === 'wrap') return posmod(2 * t, x + t) - t;
  return Math.max(-t, Math.min(t, x));
}

/**
 * The settled output of `bitcrusher.dsp` for `input`. The hold samples at index 0,
 * then every `downsample` samples, like `ba.sAndH(ba.pulse(n))` from the start of a render.
 */
export function crush(
  input: readonly number[],
  { mode, clipLevel, drive, resolution, downsample, mix, trim }: BitcrusherValues,
): number[] {
  const engaged = clipLevel < 0 || drive > 0;
  const t = dbToGain(clipLevel);
  const g = dbToGain(drive);
  const hold = Math.max(1, Math.round(downsample));
  const q = resolution < 24 ? 2 ** (1 - resolution) : 0;
  const m = mix / 100;
  const out = dbToGain(trim);
  return input.map((x, i) => {
    let wet = shape(input[i - (i % hold)] * g, mode, t, engaged);
    if (q) wet = q * Math.floor(wet / q + 0.5);
    return (x + (wet - x) * m) * out;
  });
}

const DEFAULTS = Object.fromEntries(
  MODULE_MANIFEST.groups.flatMap((group) => group.params).map((param) => [param.key, param.default]),
) as unknown as BitcrusherValues;
const CLIP = findParam(MODULE_MANIFEST, 'clipLevel') as NumberParam;
const MODE_CAPTIONS: Record<string, string> = Object.fromEntries(
  enumOptions(MODULE_MANIFEST, 'mode').map((option) => [option.value, option.caption]),
);

const formatDb = (value: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(CLIP.precision)} dB`;

const testSine = (): number[] => Array.from({ length: SCREEN_POINTS + 1 }, (_, i) => SCREEN_PEAK * Math.sin((2 * Math.PI * i) / SCREEN_POINTS));

/** `values` holds stored parameter values by key; missing keys read as the default. */
export function bitcrusherScreen(
  values: Partial<BitcrusherValues> | ParamValues,
  { bypassed = false, onParamChange, onParamCommit }: ModuleScreenOptions = {},
): ModuleScreenProps {
  const p = { ...DEFAULTS, ...values } as BitcrusherValues;
  const engaged = p.drive > 0 || p.clipLevel < 0;
  const crushed = p.resolution < 24 || p.downsample > 1;
  const on = !bypassed;
  const active = on && engaged;
  const dry = testSine();
  const out = on ? crush(dry, p) : dry;
  const hold = Math.max(1, Math.round(p.downsample));
  const q = 2 ** (1 - p.resolution);
  const mode = MODE_CAPTIONS[p.mode] ?? MODE_CAPTIONS[DEFAULTS.mode];

  let stateLabel = 'Neutral';
  if (!on) stateLabel = 'Bypassed';
  else if (engaged && crushed) stateLabel = `${mode} · crushed`;
  else if (engaged) stateLabel = mode;
  else if (crushed) stateLabel = 'Crushed';

  const detail = [
    p.resolution < 24 ? `${p.resolution} bit` : null,
    hold > 1 ? `${hold}×` : null,
  ].filter(Boolean).join(' · ') || (p.drive > 0 ? `Drive ${formatDb(p.drive)}` : '');

  return {
    label: 'Output',
    state: !on ? 'bypassed' : active ? 'engaged' : 'neutral',
    stateLabel,
    layers: ([
      on && (engaged || crushed) && p.mix > 0 ? { role: 'reference', samples: dry } : null,
      active && p.drive > 0 ? { role: 'push', samples: dry.map((v) => v * dbToGain(p.drive)) } : null,
      {
        role: 'signal',
        samples: out,
        step: true,
        dots: on && hold >= 4 ? Array.from({ length: Math.floor(SCREEN_POINTS / hold) + 1 }, (_, k) => k * hold) : undefined,
      },
    ] satisfies Array<ModuleScreenLayer | null>).filter((layer) => layer !== null),
    markers: [{
      id: CLIP.key,
      axis: 'y',
      value: p.clipLevel,
      min: CLIP.min,
      max: CLIP.max,
      step: CLIP.step,
      default: CLIP.default,
      scale: 'db-amplitude',
      mirror: true,
      zone: 'beyond',
      active,
      label: CLIP.caption,
      format: formatDb,
      onValueChange: onParamChange ? (value) => onParamChange(CLIP.key, value) : undefined,
      onValueCommit: onParamCommit ? (value) => onParamCommit(CLIP.key, value) : undefined,
    }],
    readouts: [
      { label: CLIP.caption, value: formatDb(p.clipLevel), tone: active ? 'accent' : undefined },
      { value: on ? detail : '' },
    ],
    ticks: on && p.resolution <= 4 ? Array.from({ length: 2 ** p.resolution + 1 }, (_, k) => -1 + k * q) : [],
  };
}

export default bitcrusherScreen;
