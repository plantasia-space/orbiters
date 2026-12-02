import { freezeManifest, type ModuleManifest } from '../../../schema';
import { SCALE_IDS, scaleMask, type ScaleId } from '../../../../../sync/tonality';

/**
 * Scale (ps.scale): moves each note outside a scale onto it, or drops it. SPEC:
 * ps-fe/planning/audio-modules/midi-effects/scale/SPEC.md; its screen is
 * the Strip (screen.ts).
 */

/** The scales' names, as the key menu shows them (`sync.menu.tonality.scales` in en.json). */
export const SCALE_NAMES: Readonly<Record<ScaleId, string>> = Object.freeze({
  major: 'Major', minor: 'Minor', dorian: 'Dorian', mixolydian: 'Mixolydian', lydian: 'Lydian', phrygian: 'Phrygian',
  locrian: 'Locrian', wholeTone: 'Whole Tone', halfWholeDiminished: 'Half-whole Dim.', wholeHalfDiminished: 'Whole-half Dim.',
  minorBlues: 'Minor Blues', minorPentatonic: 'Minor Pentatonic', majorPentatonic: 'Major Pentatonic', harmonicMinor: 'Harmonic Minor',
  harmonicMajor: 'Harmonic Major', dorianSharp4: 'Dorian ♯4', phrygianDominant: 'Phrygian Dominant', melodicMinor: 'Melodic Minor',
  lydianAugmented: 'Lydian Augmented', lydianDominant: 'Lydian Dominant', superLocrian: 'Super Locrian', spanish8Tone: '8-Tone Spanish',
  bhairav: 'Bhairav', hungarianMinor: 'Hungarian Minor', hirajoshi: 'Hirajoshi', inSen: 'In-Sen', iwato: 'Iwato', kumoi: 'Kumoi',
  pelogSelisir: 'Pelog Selisir', pelogTembung: 'Pelog Tembung', messiaen3: 'Messiaen 3', messiaen4: 'Messiaen 4', messiaen5: 'Messiaen 5',
  messiaen6: 'Messiaen 6', messiaen7: 'Messiaen 7',
});

/** The Scale picker's last option: the notes drawn on Keys or the Strip (`userScale`). */
export const USER_SCALE = 'user';
/** The User mask's default: Major. */
export const DEFAULT_USER_SCALE = scaleMask('major');

const OWN = { followTonality: ['off'] } as const;

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.scale',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Scale',
  label: null,

  groups: [
    {
      id: 'tonality',
      caption: 'Tonality',
      enums: [
        {
          param: 'followTonality', toggle: true, enable: true,
          options: [
            { value: 'off', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · off" },
            { value: 'on', icon: 'module-follow', text: 'Follow', caption: "Follow the Orbiter's tonality · on" },
          ],
        },
        {
          param: 'scale', menu: true, maxRows: 7, when: OWN,
          options: [
            ...SCALE_IDS.map((id) => ({ value: id, text: SCALE_NAMES[id], caption: `Scale · ${SCALE_NAMES[id]}` })),
            { value: USER_SCALE, text: 'User', caption: 'Scale · User: tap Keys or the screen', name: 'User' },
          ],
        },
      ],
      params: [
        {
          key: 'followTonality', caption: "Follow the Orbiter's tonality", type: 'enum', default: 'on', reactivity: 'live',
          description: "On: plays in the Orbiter's tonality, and follows it when it changes. Off: its own Root and Scale.",
        },
        {
          key: 'scale', caption: 'Scale', type: 'enum', default: 'major', reactivity: 'live',
          description: 'Its own scale, while not following: Live\'s 35, or User (the notes lit on Keys).',
        },
        {
          key: 'root', caption: 'Root', type: 'int', control: 'stepped', display: 'pitch-class',
          min: 0, max: 11, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live', mappable: false,
          when: OWN,
          description: 'Its own root, while not following: C … B.',
        },
        {
          key: 'userScale', caption: 'Keys', type: 'int', control: 'keys',
          min: 0, max: 4095, default: DEFAULT_USER_SCALE, step: 1, precision: 0, curve: 'lin', reactivity: 'live', pattern: true,
          description: 'The User scale: its notes as 12 bits of semitones above the root. The root is always in it.',
        },
      ],
    },
    {
      id: 'snap',
      hero: 'transpose',
      caption: 'Snap',
      // The four directions at the left, Transpose (88 px) at their right: it fits the smallest drawer.
      modesBeside: true,
      enum: {
        param: 'direction', cols: 2,
        options: [
          { value: 'nearest', icon: 'module-nearest', name: 'Nearest', caption: 'Nearest · ties go down' },
          { value: 'down', icon: 'module-down', name: 'Down', caption: 'Down · the scale note below' },
          { value: 'up', icon: 'module-up', name: 'Up', caption: 'Up · the scale note above' },
          { value: 'block', icon: 'module-block', name: 'Block', caption: 'Block · not played' },
        ],
      },
      params: [
        {
          key: 'direction', caption: 'Snap', type: 'enum', default: 'nearest', reactivity: 'live',
          description: 'Where a note outside the scale goes: the nearest scale note, the one below, the one above, or nowhere (not played).',
        },
        {
          key: 'transpose', caption: 'Transpose', unit: 'st', type: 'int', control: 'stepped',
          min: -36, max: 36, default: 0, step: 1, precision: 0, curve: 'lin', display: 'signed', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -12, equilibrium: 0, max: 5 },
          description: 'Moves every note it acts on before the snap, so the result stays in the scale.',
        },
      ],
    },
    {
      id: 'actsOn',
      caption: 'Acts on',
      stack: true,
      params: [
        {
          key: 'lowest', caption: 'Lowest', type: 'int', control: 'box', display: 'note',
          min: 0, max: 127, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 36, equilibrium: 0, max: 60 },
          description: 'The lowest incoming note it acts on (C3 = 60). Notes below pass untouched.',
        },
        {
          key: 'range', caption: 'Range', unit: 'st', type: 'int', control: 'box',
          min: 0, max: 127, default: 127, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          mapping: { min: 48, equilibrium: 127, max: 24 },
          description: 'How far above Lowest incoming notes are acted on. Notes above pass untouched.',
        },
      ],
    },
  ],

  // The screen's places (module design laws, law 5): Transpose the number, Snap the right rail's foot.
  // Scale (its first entry the Orbiter's) and Root are the screen's own (screen.ts): they write Follow too.
  screen: { topLeft: 'transpose', bottomRight: 'direction' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'scale.dsp',
    controls: {
      followTonality: 'followTonality', scale: 'scale', root: 'root', userScale: 'userScale',
      direction: 'direction', transpose: 'transpose', lowest: 'lowest', range: 'range',
    },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
