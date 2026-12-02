import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleEnumOption, type ModuleGroupEnum, type ModuleParam, type ModuleManifest } from '../../../schema';

// Parametric EQ — spec: ps-fe/planning/audio-modules/audio-effects/parametricEq/SPEC.md (approved 2026-09-25).
// Eight bands of the same five parameters, generated from the spec's default layout (§2).

/** The eight shapes, in EQ Eight's order: the .dsp reads the option index. */
export const SHAPES = Object.freeze([
  { value: 'lowCut24', name: 'Low cut 24', icon: 'hp24' },
  { value: 'lowCut12', name: 'Low cut 12', icon: 'hp' },
  { value: 'lowShelf', name: 'Low shelf', icon: 'lowshelf' },
  { value: 'bell', name: 'Bell', icon: 'bell' },
  { value: 'notch', name: 'Notch', icon: 'notch' },
  { value: 'highShelf', name: 'High shelf', icon: 'highshelf' },
  { value: 'highCut12', name: 'High cut 12', icon: 'lp' },
  { value: 'highCut24', name: 'High cut 24', icon: 'slope24' },
] as const);
export type Shape = (typeof SHAPES)[number]['value'];

/** Shapes that ignore gain: the cuts and the notch. */
export const NO_GAIN: readonly Shape[] = Object.freeze(['lowCut24', 'lowCut12', 'notch', 'highCut12', 'highCut24']);

/** A fresh instance (spec §2): bands 2, 4 and 7 on at tone.eq3's frequencies, the others off. */
export const BAND_DEFAULTS = Object.freeze([
  { shape: 'lowCut24', freq: 30, q: 0.71, on: 'off' },
  { shape: 'lowShelf', freq: 120, q: 0.71, on: 'on' },
  { shape: 'bell', freq: 300, q: 0.71, on: 'off' },
  { shape: 'bell', freq: 750, q: 0.7, on: 'on' },
  { shape: 'bell', freq: 1500, q: 0.71, on: 'off' },
  { shape: 'bell', freq: 2500, q: 0.71, on: 'off' },
  { shape: 'highShelf', freq: 3500, q: 0.71, on: 'on' },
  { shape: 'highCut24', freq: 18000, q: 0.71, on: 'off' },
] as const satisfies ReadonlyArray<{ shape: Shape; freq: number; q: number; on: 'on' | 'off' }>);

export const BANDS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8] as const);

const SHAPE_OPTIONS: readonly ModuleEnumOption[] = SHAPES.map((s) => ({ value: s.value, icon: s.icon, caption: `Shape · ${s.name}` }));
const ON_OPTIONS = (n: number): readonly ModuleEnumOption[] => [
  { value: 'off', text: 'Off', caption: `Band ${n} · Off` },
  { value: 'on', text: 'On', caption: `Band ${n} · On` },
];

const bandParams = (n: number): ModuleParam[] => {
  const d = BAND_DEFAULTS[n - 1];
  const k = `band${n}`;
  return [
    {
      key: `${k}On`, caption: 'On', type: 'enum', default: d.on, reactivity: 'live',
      description: `Band ${n} in the sound or not. An off band still runs: the cost is the same either way, and switching glides, so a toggle can flip it while a voice plays.`,
    },
    {
      key: `${k}Shape`, caption: 'Shape', type: 'enum', default: d.shape, reactivity: 'structural',
      description: `Band ${n}'s response: a low or high cut (12 or 24 dB/oct), a shelf, a bell or a notch.`,
    },
    {
      key: `${k}Freq`, caption: 'Freq', unit: 'Hz', type: 'float',
      min: 20, max: 20000, default: d.freq, step: 0.1, precision: 0,
      curve: 'exp', display: 'hz', reactivity: 'live',
      // A frequency has no "off": it rests on the band's own, down a third, up three times.
      mapping: { min: Math.max(20, d.freq / 3), max: Math.min(20000, d.freq * 3), curveLow: 'exp', curveHigh: 'exp' },
      description: `Band ${n}'s frequency: the centre of a bell or notch, the corner of a shelf or cut.`,
    },
    {
      key: `${k}Gain`, caption: 'Gain', unit: 'dB', type: 'float',
      min: -15, max: 15, default: 0, step: 0.1, precision: 1,
      curve: 'lin', display: 'db', reactivity: 'live',
      mapping: { min: -9, equilibrium: 0, max: 12 },
      na: { param: `${k}Shape`, values: NO_GAIN, note: 'not used by cuts or the notch' },
      description: `Band ${n}'s boost or cut, for a bell or a shelf.`,
    },
    {
      key: `${k}Q`, caption: 'Q', type: 'float',
      min: 0.1, max: 18, default: d.q, step: 0.01, precision: 2,
      curve: 'exp', reactivity: 'live',
      mapping: { min: Math.max(0.1, d.q / 2), max: Math.min(18, d.q * 4), curveLow: 'exp', curveHigh: 'exp' },
      description: `Band ${n}'s width (bell, notch), steepness (shelf) or resonance at the corner (cut).`,
    },
  ];
};

const bandEnums = (n: number): ModuleGroupEnum[] => [
  { param: `band${n}Shape`, options: SHAPE_OPTIONS, menu: true },
  { param: `band${n}On`, options: ON_OPTIONS(n), toggle: true, enable: true },
];

const PARAMS = BANDS.flatMap(bandParams);

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.parametricEq',
  version: '1.1.0',                   // 1.1: each band's On is live (toggle-mappable)
  domain: 'sound',
  kind: 'effect',
  type: 'Parametric EQ',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'band',
      caption: 'Band',
      // One column per band (its Shape menu, its On toggle, its number), and the selected band's
      // Freq, Gain and Q under them.
      enums: BANDS.flatMap(bandEnums),
      // The screen's label names the band: the smallest drawer gives the title's line to the knobs.
      titleWhenRoom: true,
      strip: {
        toggle: 'hexagon',
        pages: BANDS.map((n) => ({
          title: String(n), menu: `band${n}Shape`, enable: `band${n}On`, params: [`band${n}Freq`, `band${n}Gain`, `band${n}Q`],
        })),
      },
      params: PARAMS,
    },
    // The standard Output with Scale in Dry/wet's place: a half-wet EQ is a phase-smeared one.
    outputGroup({
      mix: {
        key: 'scale', caption: 'Scale', unit: '%', min: 0, max: 200, default: 100, step: 1, precision: 0,
        knob: { origin: 'center', originValue: 100 },
        // At rest the EQ is flat; one way it is as drawn, the other twice as deep.
        mapping: { min: 100, equilibrium: 0, max: 200 },
        description: 'Scales every bell and shelf gain: 0 % is flat, 200 % doubles the curve.',
      },
    }),
  ],

  scene: 'brightness',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'parametricEq.dsp',
    controls: Object.fromEntries(
      [...PARAMS.map((param) => param.key), 'scale', 'trim'].map((key) => [key, key]),
    ),
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
