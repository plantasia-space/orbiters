import { outputGroup } from '../../../sections';
import { freezeManifest, type ModuleManifest } from '../../../schema';

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.filters',
  version: '1.3.0',                   // 1.3: coefficients at block rate, rational saturation (cost)
  domain: 'sound',
  kind: 'effect',
  type: 'Filters',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'filter',
      caption: 'Filter',
      // Two live switches, each one button that flips between its options (and a toggle can flip
      // them while a voice plays). Slope shows its curve and its number; Character its name.
      enums: [
        {
          param: 'slope',
          toggle: true,
          options: [
            { value: '12', icon: 'slope12', text: '12', name: '12 dB/oct', caption: 'Slope 12 dB/oct' },
            { value: '24', icon: 'slope24', text: '24', name: '24 dB/oct', caption: 'Slope 24 dB/oct' },
          ],
        },
        {
          param: 'character',
          toggle: true,
          options: [
            { value: 'clean', text: 'Clean', caption: 'Character · Clean' },
            { value: 'analog', text: 'Analog', caption: 'Character · Analog' },
          ],
        },
      ],
      // The module's sound is mostly this one parameter: it leads the group, larger.
      hero: 'position',
      params: [
        {
          key: 'slope', caption: 'Slope', type: 'enum', default: '24', reactivity: 'live',
          description: 'Filter steepness: 12 dB/oct is gentler and half the stages; 24 dB/oct is the steep mixer-filter feel.',
        },
        {
          key: 'character', caption: 'Character', type: 'enum', default: 'clean', reactivity: 'live',
          description: 'Clean is linear; Analog adds soft saturation inside the filter.',
        },
        {
          key: 'position', caption: 'Position', unit: null, type: 'float',
          min: -1, max: 1, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'filter-position', reactivity: 'live',
          mapping: { min: -0.9, equilibrium: 0, max: 0.75 },
          knob: { origin: 'center', sweep: 300, detent: 0.03 },
          description: 'Left closes a low-pass (20 kHz to 20 Hz), right opens a high-pass (20 Hz to 20 kHz); the centre is the dry sound.',
        },
        {
          key: 'resonance', caption: 'Resonance', unit: '%', type: 'float',
          min: 0, max: 1, default: 0, step: 0.01, precision: 0,
          curve: 'lin', display: 'percent', reactivity: 'live',
          mapping: { min: 0.4, equilibrium: 0, max: 0.75 },
          description: 'Peak at the cutoff. Fades in away from the centre, so the centre stays clean at any setting.',
        },
      ],
    },
    // The standard Output section: Level −24…+12 dB, no Dry/wet (a half-wet filter is rarely wanted).
    outputGroup({
      mix: false,
      trim: { step: 0.5, description: 'Output make-up: resonance and the slope change the level.' },
    }),
  ],

  // The Plant: Position is the number (and the cut across the plant), Resonance the meter.
  screen: { topLeft: 'position', bottomLeft: 'resonance', topRight: 'slope', bottomRight: 'character' },
  scene: 'brightness',
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'filters.dsp',
    controls: {
      slope: 'slope', character: 'character', position: 'position', resonance: 'resonance', trim: 'trim',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
