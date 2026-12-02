import { freezeManifest, type ModuleGroupEnum, type ModuleManifest, type When } from '../../../schema';

// Utility — spec: ps-fe/planning/audio-modules/audio-effects/utility/SPEC.md (v1.2, the GUI decisions
// at its end override §2 / §8). A stereo channel's housekeeping in one insert. Mode Stereo | Mid/Side,
// one world at a time: what can't act in the current one is hidden, never greyed (the design).
// Two groups, each a two-column grid of equal buttons (`modeGrid`): Utility and Output. No Dry/wet +
// Level (the audio effects standard's exception, §1): Gain, Balance and Mute are its output. Loads as a
// bypass, bit for bit, the same on every body. Audition, Solo M and Solo S are monitor controls: the
// Studio sets them on the running unit, nothing stores them.

const ST: When = { mode: ['stereo'] };
const MS: When = { mode: ['ms'] };
/** Stereo with two channels (Left / Right put one channel in both: nothing to make mono or narrow). */
const TWO = { mode: ['stereo'], channel: ['stereo', 'swap'] } as const;
/** Bass mono shows in Mid/Side, or in Stereo with two channels and Mono off. */
const BASS: When = [MS, { ...TWO, mono: ['off'] }];
/** Its frequency and Audition: while it shows and is on. */
const BASS_ON: When = [{ ...MS, bassOn: ['on'] }, { ...TWO, mono: ['off'], bassOn: ['on'] }];

/** An Off / On switch: a button that flips, filled in the accent while on. */
const onOff = (param: string, text: string, off: string, on: string, when?: When): ModuleGroupEnum => ({
  param, toggle: true, enable: true,
  options: [
    { value: 'off', text, caption: `${text} · off: ${off}` },
    { value: 'on', text, caption: `${text} · on: ${on}` },
  ],
  ...(when ? { when } : {}),
});
const enumParam = (key: string, caption: string, description: string, extra: { monitor?: true; default?: string } = {}) => ({
  key, caption, type: 'enum' as const, default: extra.default ?? 'off', reactivity: 'live' as const,
  ...(extra.monitor ? { monitor: true as const } : {}), description,
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.utility',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Utility',
  label: null,                         // no fantasy name: the module is its real type (header)

  groups: [
    {
      id: 'utility',
      caption: 'Utility',
      // Two columns of equal buttons: Stereo · Mid/Side / Ø L · Ø R / Channel ▾ · Mono /
      // Bass mono · Audition; in Mid/Side, Solo M · Solo S in place of the Stereo rows.
      modeGrid: 2,
      // The switches at the left, Width (or Mid and Side) at their right: 64 px knobs in every drawer.
      modesBeside: true,
      // The smallest drawer gives the title line to the controls.
      titleWhenRoom: true,
      enums: [
        {
          param: 'mode',
          options: [
            { value: 'stereo', text: 'Stereo', caption: 'Mode · Stereo: work on Left and Right' },
            { value: 'ms', text: 'Mid/Side', caption: 'Mode · Mid/Side: work on the Mid and the Side' },
          ],
        },
        onOff('invertL', 'Ø L', 'the left as it came in', 'the left\'s polarity flipped', ST),
        onOff('invertR', 'Ø R', 'the right as it came in', 'the right\'s polarity flipped', ST),
        {
          // A menu of four: no toggle mapping (MDS §6.1).
          param: 'channel', menu: true, when: ST,
          options: [
            { value: 'stereo', text: 'Stereo', name: 'Stereo', caption: 'Channel · Stereo: both channels as they are' },
            { value: 'left', text: 'Left', name: 'Left', caption: 'Channel · Left: the left channel in both speakers' },
            { value: 'right', text: 'Right', name: 'Right', caption: 'Channel · Right: the right channel in both speakers' },
            { value: 'swap', text: 'Swap', name: 'Swap', caption: 'Channel · Swap: left and right exchanged' },
          ],
        },
        onOff('mono', 'Mono', 'stereo', 'both speakers play the middle', TWO),
        onOff('soloMid', 'Solo M', 'the whole sound', 'only the Mid (not saved)', MS),
        onOff('soloSide', 'Solo S', 'the whole sound', 'only the Side (not saved)', MS),
        onOff('bassOn', 'Bass mono', 'the lows as they are', 'the lows under the frequency kept in the middle', BASS),
        onOff('bassAudition', 'Audition', 'the whole sound', 'only the lows Bass mono keeps in the middle, to set its frequency (not saved)', BASS_ON),
      ],
      params: [
        enumParam('mode', 'Mode', 'Stereo works on the left and right channels. Mid/Side works on the middle and the sides instead.', { default: 'stereo' }),
        enumParam('invertL', 'Ø L', 'Flips the left channel\'s polarity. With only one side flipped, a centred sound vanishes when the two are summed to mono.'),
        enumParam('invertR', 'Ø R', 'Flips the right channel\'s polarity. With only one side flipped, a centred sound vanishes when the two are summed to mono.'),
        enumParam('channel', 'Channel', 'Stereo plays both channels as they are; Left or Right plays that one channel in both speakers; Swap exchanges them.', { default: 'stereo' }),
        enumParam('mono', 'Mono', 'Sums both channels to the middle, so both speakers play the same thing. Width and Bass mono step aside while it is on.'),
        enumParam('soloMid', 'Solo M', 'Listen to only the Mid. For listening while you set it: not saved.', { monitor: true }),
        enumParam('soloSide', 'Solo S', 'Listen to only the Side. For listening while you set it: not saved.', { monitor: true }),
        enumParam('bassOn', 'Bass mono', 'On: everything below the frequency is kept in the middle, so the low end stays solid and centred.'),
        enumParam('bassAudition', 'Audition', 'Bass mono\'s listen: hear only the lows it keeps in the middle, to set the frequency. Not saved.', { monitor: true }),
        {
          key: 'width', caption: 'Width', unit: '%', type: 'float',
          min: 0, max: 200, default: 100, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          // 100 % is the input: a detent there, narrower one way, wider the other.
          knob: { origin: 'start', detent: 0.03, marks: [100] },
          mapping: { min: 40, equilibrium: 100, max: 160 },
          when: { ...TWO, mono: ['off'] },
          description: 'How wide the stereo image is: 0 % is mono, 100 % as it came in, 200 % twice the sides. A wider sound gets louder; the Stereo widener holds the level instead.',
        },
        {
          key: 'midLevel', caption: 'Mid', unit: 'dB', type: 'float',
          min: -60, max: 6, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center', originValue: 0, detent: 0.03, marks: [0] },
          mapping: { min: -12, equilibrium: 0, max: 6 },
          when: MS,
          description: 'The level of the middle. At the bottom it is silent.',
        },
        {
          key: 'sideLevel', caption: 'Side', unit: 'dB', type: 'float',
          min: -60, max: 12, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center', originValue: 0, detent: 0.03, marks: [0] },
          mapping: { min: -12, equilibrium: 0, max: 6 },
          when: MS,
          description: 'The level of the sides. At the bottom only the middle is left.',
        },
        {
          key: 'bassMono', caption: 'Bass mono', unit: 'Hz', type: 'float',
          min: 50, max: 500, default: 120, step: 1, precision: 0, curve: 'exp', display: 'hz', reactivity: 'live',
          knob: { origin: 'start' },
          mapping: { min: 60, equilibrium: 120, max: 250, curveLow: 'exp', curveHigh: 'exp' },
          when: BASS_ON,
          description: 'Bass mono\'s frequency: everything below it is kept in the middle.',
        },
      ],
    },
    {
      id: 'output',
      caption: 'Output',
      modeGrid: 2,
      titleWhenRoom: true,
      enums: [
        onOff('mute', 'Mute', 'sounding', 'silent'),
        onOff('dc', 'DC', 'no filter', 'a 5 Hz filter takes the DC off'),
      ],
      params: [
        enumParam('mute', 'Mute', 'Silences the sound.'),
        enumParam('dc', 'DC', 'Removes a constant offset (DC) that pushes the waveform off centre, without touching the bass.'),
        {
          key: 'gain', caption: 'Gain', unit: 'dB', type: 'float',
          min: -60, max: 24, default: 0, step: 0.01, precision: 1, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center', originValue: 0, detent: 0.03, marks: [0] },
          mapping: { min: -12, equilibrium: 0, max: 6 },
          description: 'Turns the sound up or down. At the bottom it is silent.',
        },
        {
          key: 'balance', caption: 'Balance', unit: null, type: 'float',
          min: -50, max: 50, default: 0, step: 0.01, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center', detent: 0.03, marks: [0] },
          mapping: { min: -25, equilibrium: 0, max: 25 },
          when: ST,
          description: 'Leans the sound to one side by turning the other side down. Stereo mode.',
        },
      ],
    },
  ],

  // The Visual step's position scene (as the Stereo widener's: Width and Balance are where the sound sits).
  scene: 'position',

  render: 'faust',
  dsp: {
    file: 'utility.dsp',
    controls: {
      mode: 'mode', invertL: 'invertL', invertR: 'invertR', channel: 'channel', mono: 'mono',
      soloMid: 'soloMid', soloSide: 'soloSide', bassOn: 'bassOn', bassAudition: 'bassAudition',
      width: 'width', midLevel: 'midLevel', sideLevel: 'sideLevel', bassMono: 'bassMono',
      mute: 'mute', dc: 'dc', gain: 'gain', balance: 'balance',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
