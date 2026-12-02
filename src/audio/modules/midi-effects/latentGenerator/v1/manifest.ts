import { freezeManifest, type ModuleManifest, type ModuleParam } from '../../../schema';
import { SCALE_IDS } from '../../../../../sync/tonality';
import { SCALE_NAMES } from '../../scale/v1/manifest';
import { NO_SCALE } from '../../stepSequencer/v1/steps';
import { DEFAULT_MODEL, DRUM_LANES, GM_KEYS, KIND_ICON, KIND_WORD, KINDS, LENGTHS, noteKey } from './loop';
import { DEFAULT_NOTE_VALUE, FIRST_BEAT_VALUE, NOTE_VALUES } from '../../../../notes/timing';

/**
 * Latent Generator (ps.latentGenerator): a small trained model turns a point in a 3-D space into a loop
 * (2 bars, drums or a melody; or a voices model's 4 bars, every voice sent to a dimension), and the Orbiter's X / Y / Z
 * axes move that point. A decoder worker runs the
 * model (`models/latentDecoder.ts`) and the note layer plays its loop (`render: 'player'`).
 * SPEC: ps-fe/planning/audio-modules/midi-effects/generator/SPEC.md.
 */

// A voices model shows both: Density shapes its drums, Accent, the key and Octave its chords and lines.
const DRUMS = { kind: ['drums', 'voices'] };
const MELODY = { kind: ['melody', 'voices'] };
const FOLLOWING = { param: 'followTonality', values: ['on'], note: "following the Orbiter's tonality" } as const;

/** An axis of the space: bipolar, 0 the model's most typical loop (SPEC §3.2). */
const axis = (key: 'x' | 'y' | 'z', dim: number): ModuleParam => ({
  key, caption: key.toUpperCase(), unit: '%', type: 'int', display: 'signed', min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
  reactivity: 'live', knob: { origin: 'center' }, mapping: { min: -100, equilibrium: 0, max: 100 },
  description: `Moves the point along the space's dimension ${dim}: 0 % is the model's most typical loop, ±100 % its edge.`,
});

/** Each drum lane's key, so a kit with another layout can be matched (SPEC §3.4): a folded group, drums only. */
const NOTES: ModuleParam[] = DRUM_LANES.map((lane, i): ModuleParam => ({
  key: noteKey(i), caption: `${lane} · Note`, type: 'int', display: 'note', min: 0, max: 127, default: GM_KEYS[i], step: 1, precision: 0,
  curve: 'lin', reactivity: 'live', mappable: false, when: DRUMS, description: `The key the ${lane.toLowerCase()} lane plays on the instrument after it.`,
}));

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.latentGenerator',
  version: '1.2.0',
  domain: 'sound',
  kind: 'generator',
  type: 'Latent Space',
  label: 'Latent Space',

  groups: [
    // What it makes and the model that makes it: one menu, the models under their kind (drawn by the
    // host from the libraries, so a new style needs no app change). The rack stores the model's reference.
    {
      id: 'source',
      caption: 'Model',
      enum: {
        param: 'kind', menu: true,
        options: [...KINDS, 'voices' as const].map((kind) => ({ value: kind, icon: KIND_ICON[kind], text: KIND_WORD[kind], caption: `Kind · ${KIND_WORD[kind]}` })),
      },
      params: [
        { key: 'kind', caption: 'Kind', type: 'enum', default: 'melody', reactivity: 'live', mappable: false, description: 'What it makes: percussion, a melody, or several voices.' },
        {
          key: 'model', caption: 'Model', type: 'text', default: DEFAULT_MODEL, maxLength: 160, reactivity: 'live',
          description: 'The model that plays: percussion, a melody or several voices, in a style (Groove, House, Bach …), each learned from its own music.',
        },
        {
          key: 'voices', caption: 'Voices', type: 'text', default: '', maxLength: 160, reactivity: 'live',
          description: 'Where each voice of a voices model plays: `<voice>=<dimension>` pairs joined by `;` (`drums=I;bass=III`), the dimension a numeral of the same body, `-` for Off; empty: the first voice here, the others Off.',
        },
      ],
    },
    {
      id: 'model',
      caption: 'Take',
      params: [
        {
          key: 'variation', caption: 'Variation', type: 'int', control: 'stepped', min: 1, max: 16, default: 1, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 1, equilibrium: 1, max: 16 },
          description: 'Another take of the same place in the space: other draws of the same loop (percussion: with Temperature above 50 %).',
        },
        {
          key: 'length', caption: 'Length', type: 'int', control: 'stepped', min: 0, max: LENGTHS.length - 1, default: LENGTHS.length - 1, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mapping: { min: 0, equilibrium: LENGTHS.length - 1, max: LENGTHS.length - 1 },
          description: 'How much of the loop plays, round and round: 1 beat, 2 beats, 1 bar, 2 bars or 4 bars (a voices model\'s whole loop; the others make 2).',
        },
        {
          key: 'rate', caption: 'Rate', type: 'int', control: 'stepped',
          min: FIRST_BEAT_VALUE, max: NOTE_VALUES.length - 1, default: DEFAULT_NOTE_VALUE, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          description: 'How long a step of the loop is: at 1/16 it plays as made, 1/8 at half speed. Kept while another dimension clocks it.',
        },
        {
          key: 'clock', caption: 'Clock', type: 'text', default: '', maxLength: 64, reactivity: 'live',
          description: 'Plays the loop\'s next note on another dimension\'s hits instead of a note value: `<dimension>:<voices>` (`III:1,4`), empty for the note value.',
        },
      ],
    },
    {
      id: 'space',
      caption: 'Space',
      params: [axis('x', 1), axis('y', 2), axis('z', 3)],
    },
    {
      id: 'shape',
      caption: 'Shape',
      hero: 'temperature',
      params: [
        {
          key: 'temperature', caption: 'Temperature', unit: '%', type: 'int', min: 0, max: 100, default: 50, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 50, max: 100 },
          description: 'How freely the loop is drawn from the model. 50 %: the model\'s own. Lower: its most likely loop (percussion straight on the grid at 0 %). Higher: looser, more surprising (percussion draws extra hits and their feel).',
        },
        {
          key: 'density', caption: 'Density', unit: '%', type: 'int', display: 'signed', min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', knob: { origin: 'center' }, mapping: { min: -60, equilibrium: 0, max: 60 }, slot: 'shape', when: DRUMS,
          description: 'More hits up, only the surest down: 0 % plays the model\'s own hits.',
        },
        {
          key: 'accent', caption: 'Accent', unit: '%', type: 'int', min: 0, max: 100, default: 100, step: 1, precision: 0, curve: 'lin',
          reactivity: 'live', mapping: { min: 0, equilibrium: 100, max: 100 }, slot: 'shape', when: MELODY,
          description: 'How much the notes follow a drummer\'s accents: 0 % plays every note at one velocity.',
        },
      ],
    },
    {
      id: 'notes',
      caption: 'Notes',
      enums: [
        {
          param: 'followTonality', toggle: true, enable: true, when: MELODY,
          options: [
            { value: 'off', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · off" },
            { value: 'on', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · on" },
          ],
        },
        {
          param: 'scale', menu: true, maxRows: 7, when: MELODY,
          options: [
            { value: NO_SCALE, text: 'No scale', caption: 'Scale · none', name: 'No scale' },
            ...SCALE_IDS.map((id) => ({ value: id, text: SCALE_NAMES[id], caption: `Scale · ${SCALE_NAMES[id]}` })),
          ],
        },
      ],
      params: [
        {
          key: 'followTonality', caption: "Follow the Orbiter's tonality", type: 'enum', default: 'on', reactivity: 'live',
          description: "On: the melody plays in the Orbiter's key and scale. Off: its own Root and Scale.",
        },
        {
          key: 'scale', caption: 'Scale', type: 'enum', default: NO_SCALE, reactivity: 'live', follows: { ...FOLLOWING, tonality: 'scale', none: NO_SCALE },
          description: 'Its own scale, while not following.',
        },
        {
          key: 'octave', caption: 'Octave', unit: 'oct', type: 'int', control: 'stepped', display: 'signed', min: -2, max: 2, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', knob: { origin: 'center' }, mappable: false, when: MELODY, description: 'Moves the melody by octaves.',
        },
        {
          key: 'root', caption: 'Root', type: 'int', control: 'stepped', display: 'pitch-class', min: 0, max: 11, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live', mappable: false, when: MELODY, follows: { ...FOLLOWING, tonality: 'root' }, description: 'Its own root, while not following: C … B.',
        },
      ],
    },
    { id: 'lanes', caption: 'Lanes', fold: true, params: NOTES },
    // The play surface (its tab): the loop, the pad, the Spots. It edits the parameters above.
    { id: 'loop', caption: 'Loop', surface: 'latent', params: [] },
  ],

  // The number is Temperature, the meter Density (drums) or Accent (melody), the right ladder Z; the
  // crosshair over the loop is where the point is, dragged to move X and Y.
  screen: {
    topLeft: 'temperature', bottomLeft: 'shape', topRight: 'z',
    crosshairs: [{ x: 'x', y: 'y' }],
  },
  scene: null,
  wetExport: false,

  render: 'player',
  player: 'generator',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
