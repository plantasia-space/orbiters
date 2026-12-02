import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

// Reverb — spec: ps-fe/planning/audio-modules/audio-effects/reverb/SPEC.md. An algorithmic
// room-to-hall reverb (zita-rev1's FDN, our fork in ps_reverb.lib). Three groups: Space · Tone ·
// Output. Its home is a Moon, where the Studio starts Dry/wet at 100 %; as an insert it loads as a
// bypass (Dry/wet 0 %).

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.reverb',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Reverb',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'space',
      caption: 'Space',
      // Freeze in the title row: a live Off / On, toggle-mappable (MDS §6.1).
      enum: {
        param: 'freeze', toggle: true, enable: true,
        options: [
          { value: 'off', icon: 'lucide-snowflake', text: 'Freeze', caption: 'Freeze · off' },
          { value: 'on', icon: 'lucide-snowflake', text: 'Freeze', caption: 'Freeze · on: holds the tail forever and stops new sound from getting in' },
        ],
      },
      hero: 'decay',
      params: [
        {
          key: 'freeze', caption: 'Freeze', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Holds the tail forever and stops new sound from getting in.',
        },
        {
          key: 'decay', caption: 'Decay', unit: 's', type: 'float',
          min: 0.2, max: 20, default: 2.5, step: 0.01, precision: 2,
          curve: 'exp', display: null, reactivity: 'live',
          mapping: { min: 0.8, equilibrium: 2.5, max: 8, curveLow: 'log', curveHigh: 'exp' },
          description: 'How long the tail rings, in seconds, before it fades by 60 dB.',
        },
        {
          key: 'preDelay', caption: 'Pre-delay', unit: 'ms', type: 'float',
          min: 0, max: 200, default: 10, step: 0.5, precision: 1,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 0, equilibrium: 10, max: 80, curveLow: 'lin', curveHigh: 'exp' },
          description: 'A gap before the reverb starts: keeps the sound in front of its room.',
        },
        {
          key: 'bass', caption: 'Bass', unit: '×', type: 'float',
          min: 0.5, max: 2, default: 1, step: 0.01, precision: 2,
          curve: 'exp', display: null, reactivity: 'live', knob: { origin: 'center', originValue: 1 },
          mapping: { min: 0.6, equilibrium: 1, max: 1.6 },
          description: 'How long the low end rings, compared to Decay: below ×1 keeps long tails clean.',
        },
      ],
    },
    {
      id: 'tone',
      caption: 'Tone',
      params: [
        {
          key: 'damping', caption: 'Damping', unit: 'Hz', type: 'float',
          min: 1000, max: 20000, default: 6000, step: 10, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 12000, equilibrium: 6000, max: 2500, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Above this frequency the tail fades faster: lower sounds darker and further away.',
        },
        {
          key: 'lowCut', caption: 'Low cut', unit: 'Hz', type: 'float',
          min: 20, max: 1000, default: 20, step: 1, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20, equilibrium: 20, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Removes lows before the reverb, so the tail doesn\'t get muddy.',
        },
        {
          key: 'highCut', caption: 'High cut', unit: 'Hz', type: 'float',
          min: 2000, max: 20000, default: 20000, step: 10, precision: 0,
          curve: 'exp', display: 'hz', reactivity: 'live',
          mapping: { min: 20000, equilibrium: 20000, max: 4000, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Removes highs before the reverb, for a softer, darker tail.',
        },
        {
          key: 'width', caption: 'Width', unit: '%', type: 'float',
          min: 0, max: 100, default: 100, step: 1, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 50, equilibrium: 100, max: 100 },
          description: 'How wide the tail spreads: 0 % is a mono tail.',
        },
      ],
    },
    // Dry/wet loads at 0 %: a bypass on an insert. On a Moon the Studio writes 100 %.
    outputGroup({ mix: { default: 0 } }),
  ],

  // The Visual step's reverb scene: it reads a meter on the wet path (audio effects standard §2).
  // The screen's left rail: the number and the meter (module design laws, law 5).
  screen: { topLeft: 'decay', topRight: 'freeze', bottomLeft: 'mix', bottomRight: 'preDelay', crosshairs: [{ x: 'width', y: 'damping' }] },
  scene: 'space',
  wetExport: true,

  render: 'faust',
  dsp: {
    file: 'reverb.dsp',
    controls: {
      freeze: 'freeze', decay: 'decay', preDelay: 'preDelay', bass: 'bass',
      damping: 'damping', lowCut: 'lowCut', highCut: 'highCut', width: 'width', mix: 'mix', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
