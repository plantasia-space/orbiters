import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import { DEFAULT_NOTES, DRUM_FX, MAX_VOICES, ROLL_RATES, voiceKey } from './drums';

/**
 * Drum Sequencer (ps.drumSequencer): pads, beats and steps. One row of steps per
 * drum voice, beats that switch on the Orbiter's launch grid, two strips that bend the notes on their
 * way out. Its beats are the slot's pattern (too large for parameters), played by the note layer's
 * drum player; these are its parameters. SPEC: ps-fe/planning/audio-modules/midi-effects/drumSequencer/SPEC.md.
 */

const FX_TEXT: Record<(typeof DRUM_FX)[number], string> = {
  beatRoll: 'Beat roll', stutter: 'Stutter', skip: 'Skip', reverse: 'Reverse',
  density: 'Density', velocity: 'Velocity', swing: 'Swing', transpose: 'Transpose',
};

/** A step, as far as the transport counts them: an anchor the editor writes (SPEC §3.6, §4.3). */
const anchor = (key: string, caption: string, description: string, rest = 0): ModuleParam => ({
  key, caption, unit: 'steps', type: 'int', min: -1e7, max: 1e7, default: rest, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', pattern: true, description,
});

/** Each voice's note, gate and level (SPEC §8, Voices), 32 of each; the mutes are toggles, below. */
const VOICES: ModuleParam[] = Array.from({ length: MAX_VOICES }, (_, v): ModuleParam[] => [
  {
    key: voiceKey('note', v), caption: `Voice ${v + 1} · Note`, type: 'int', display: 'note', min: 0, max: 127, default: DEFAULT_NOTES[v],
    step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true, description: 'Which drum the voice plays: a key of the instrument after it.',
  },
  {
    key: voiceKey('gate', v), caption: `Voice ${v + 1} · Gate`, unit: 'steps', type: 'int', min: 1, max: 16, default: 1,
    step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true, description: 'How long its notes last, in steps.',
  },
  {
    key: voiceKey('level', v), caption: `Voice ${v + 1} · Level`, unit: '%', type: 'int', min: 0, max: 100, default: 100,
    step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true, description: "Scales the voice's velocities.",
  },
]).flat();

/**
 * Each voice's mute, a switch an Orbiter's toggle can flip (a performance: drop the hats on a press).
 * Read as on for 'on' or 1, which older racks hold.
 */
const MUTES: ModuleParam[] = Array.from({ length: MAX_VOICES }, (_, v): ModuleParam => ({
  key: voiceKey('mute', v), caption: `Voice ${v + 1} · Mute`, type: 'enum', default: 'off', reactivity: 'live',
  description: "Silences the voice from the launch grid's next boundary.",
}));

/** A two-way switch's options: off, then on. */
const offOn = (key: string, text: string, caption: string, on: string) => ({
  param: key, toggle: true as const,
  options: [{ value: 'off', text, caption: `${caption} · off` }, { value: 'on', text, caption: `${caption} · on: ${on}` }],
});

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.drumSequencer',
  version: '1.0.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Drum sequencer',
  label: null,

  groups: [
    {
      id: 'play',
      caption: 'Play',
      enums: [
        offOn('roll', 'Roll', 'Roll', 'a held pad repeats at the roll rate'),
        offOn('beatRoll', 'Beat roll', 'Beat roll', 'the beat repeats a slice of the roll rate'),
      ],
      params: [
        {
          key: 'pads', caption: 'Pads', type: 'int', control: 'stepped', min: 8, max: 16, default: 16, step: 8, precision: 0, curve: 'lin',
          reactivity: 'structural', description: 'Eight or sixteen, chosen when the module is made: twice as many voices and beats.',
        },
        {
          key: 'beat', caption: 'Beat', type: 'int', control: 'stepped', min: 1, max: MAX_VOICES, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mappable: false, description: "The beat that plays; a new one starts on the Orbiter's launch grid.",
        },
        {
          key: 'swing', caption: 'Swing', unit: '%', type: 'int', min: 50, max: 75, default: 50, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 50, equilibrium: 50, max: 70 }, description: 'Delays every odd sixteenth: 50 % is straight.',
        },
        {
          key: 'human', caption: 'Human', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 60 }, description: 'A seeded drift of timing and velocity, the same on every peer.',
        },
        { key: 'roll', caption: 'Roll', type: 'enum', default: 'off', reactivity: 'live', description: 'A held pad repeats at the roll rate while the transport runs.' },
        { key: 'beatRoll', caption: 'Beat roll', type: 'enum', default: 'off', reactivity: 'live', description: 'The beat repeats a slice of the roll rate\'s length, from where it went on.' },
        {
          key: 'rollRate', caption: 'Roll rate', type: 'int', control: 'stepped', min: 0, max: ROLL_RATES.length - 1, default: 2, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 1, equilibrium: 2, max: 3 }, description: 'How fast Roll repeats: 1/4, 1/8, 1/16 or 1/32.',
        },
      ],
    },
    {
      id: 'fx',
      caption: 'FX',
      enums: [
        ...[1, 2].map((n) => ({
          param: `fx${n}Type`, menu: true,
          options: DRUM_FX.map((type) => ({ value: type, text: FX_TEXT[type], caption: `FX ${n} · ${FX_TEXT[type]}` })),
        })),
        ...[1, 2].map((n) => offOn(`fx${n}Latch`, 'Latch', `FX ${n} latch`, 'the strip keeps its amount when let go')),
      ],
      params: [
        { key: 'fx1Type', caption: 'FX 1', type: 'enum', default: 'beatRoll', reactivity: 'live', description: "The first strip's effect." },
        {
          key: 'fx1Amount', caption: 'FX 1 amount', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 100 }, description: 'How far the first strip bends the notes going out; 0 % leaves them.',
        },
        { key: 'fx2Type', caption: 'FX 2', type: 'enum', default: 'density', reactivity: 'live', description: "The second strip's effect." },
        {
          key: 'fx2Amount', caption: 'FX 2 amount', unit: '%', type: 'int', min: 0, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 100 }, description: 'How far the second strip bends the notes going out; 0 % leaves them.',
        },
        { key: 'fx1Latch', caption: 'FX 1 latch', type: 'enum', default: 'off', reactivity: 'live', description: 'Let go, the first strip keeps its amount (else it falls back to 0 %).' },
        { key: 'fx2Latch', caption: 'FX 2 latch', type: 'enum', default: 'off', reactivity: 'live', description: 'Let go, the second strip keeps its amount.' },
      ],
    },
    {
      id: 'mutes',
      caption: 'Mutes',
      enums: Array.from({ length: MAX_VOICES }, (_, v) => offOn(voiceKey('mute', v), `Mute ${v + 1}`, `Voice ${v + 1} mute`, "silent from the launch grid's next boundary")),
      params: MUTES,
    },
    {
      id: 'euclid',
      caption: 'Generate',
      enum: {
        param: 'euclid', toggle: true,
        options: [
          { value: 'off', text: 'Euclid', caption: 'Euclid · off' },
          { value: 'on', text: 'Euclid', caption: "Euclid · on: the voice's row plays the Euclid rhythm, live" },
        ],
      },
      params: [
        { key: 'euclid', caption: 'Euclid', type: 'enum', default: 'off', reactivity: 'live', description: "Plays a voice's row as a Euclid rhythm, live: nothing is written until Apply." },
        {
          key: 'euclidVoice', caption: 'Euclid · Voice', type: 'int', min: 1, max: MAX_VOICES, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', pattern: true, description: 'The voice whose row Euclid plays.',
        },
        {
          key: 'euclidHits', caption: 'Euclid · Hits', type: 'int', control: 'stepped', min: 0, max: 16, default: 4, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 1, equilibrium: 4, max: 12 }, description: 'Onsets per bar, spread as evenly as they go.',
        },
        {
          key: 'euclidRotate', caption: 'Euclid · Rotate', type: 'int', control: 'stepped', min: 0, max: 15, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 15 }, description: 'Turns the onsets later by steps.',
        },
        {
          key: 'euclidChance', caption: 'Euclid · Chance', unit: '%', type: 'int', min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 40, equilibrium: 100, max: 100 }, description: 'The odds each onset plays.',
        },
        {
          key: 'euclidMutate', caption: 'Euclid · Mutate', unit: '%', type: 'int', min: 0, max: 100, default: 30, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 0, max: 100 }, description: 'Live, onsets move a step and ghost notes appear, anew every bar; the Mutate button nudges the written row by it.',
        },
      ],
    },
    {
      id: 'drums',
      caption: 'Pads',
      surface: 'drums',
      params: [
        ...VOICES,
        {
          key: 'tuneBase', caption: 'Tunings · Base', unit: 'steps', type: 'int', min: -24, max: 24, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', pattern: true,
          description: "The Tunings pads' middle, in steps of the Orbiter's scale from the voice's own pitch (semitones when it has no scale).",
        },
        {
          key: 'tuneSpread', caption: 'Tunings · Spread', unit: 'steps', type: 'int', min: 1, max: 3, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', pattern: true, description: "Steps of the Orbiter's scale between two Tunings pads (semitones when it has no scale).",
        },
        anchor('beatAt', 'Beat from', 'The step the playing beat started on (its step 1).'),
        {
          key: 'beatPrev', caption: 'Beat before', type: 'int', min: 1, max: MAX_VOICES, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', pattern: true, description: 'The beat that plays before the switch.',
        },
        anchor('beatPrevAt', 'Beat before, from', 'The step the beat before started on.'),
        anchor('fx1At', 'FX 1 from', 'The step the first strip rose off zero (Beat roll loops from there).'),
        anchor('fx2At', 'FX 2 from', 'The step the second strip rose off zero.'),
        anchor('beatRollAt', 'Beat roll from', 'The step Beat roll went on (it repeats the slice from there).'),
        anchor('muteAt', 'Mutes from', 'The step a mute tapped with Shift takes hold on; −1: the launch grid\'s next boundary.', -1),
      ],
    },
  ],

  scene: null,
  wetExport: false,

  render: 'player',
  player: 'drums',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
