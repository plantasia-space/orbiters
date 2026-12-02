import { findParam, freezeManifest, type ModuleGroup, type ModuleManifest, type ModuleParam } from '../../../schema';
import { MODULE_MANIFEST as AUDIO_PLAYER_MANIFEST } from '../../audioPlayer/v1/manifest';

// Granular: a cloud of grains read from the Orbiter's own track, crossfaded with the track as an
// included audio player plays it. Its renderer is host.ts (MODULE_DESIGN_STANDARD.md §4.2): the grains
// run inside the player's time-stretch worklet and read the PCM it already holds.
//
// The Player group is the included player's own controls, with the Audio player's keys, captions and
// rules, so they can be mapped; it folds to a column. Grain keys carry the `grain` prefix so they
// never collide with the player's.

const player = (key: string): ModuleParam => {
  const param = findParam(AUDIO_PLAYER_MANIFEST, key);
  if (!param) throw new Error(`[Granular] The audio player has no ${key}.`);
  return param as ModuleParam;
};
const playerGroup = (id: string): ModuleGroup => {
  const group = AUDIO_PLAYER_MANIFEST.groups.find((candidate) => candidate.id === id);
  if (!group) throw new Error(`[Granular] The audio player has no ${id} group.`);
  return group as ModuleGroup;
};
const SPEED_PITCH = playerGroup('speedPitch');
const CHARACTER = playerGroup('character');

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.granular',
  version: '1.0.0',
  domain: 'sound',
  kind: 'instrument',
  plays: 'track',
  type: 'Granular',
  label: null,

  groups: [
    {
      id: 'player',
      caption: 'Player',
      inline: true,
      fold: true,
      hero: 'speed',
      enums: [...(SPEED_PITCH.enums ?? []), ...(CHARACTER.enum ? [CHARACTER.enum] : [])],
      params: [player('speed'), player('stretch'), player('quantize'), player('pitch'), player('formant'), player('formantKeep'), player('tonality')],
    },
    {
      id: 'grain',
      caption: 'Grain',
      params: [
        {
          key: 'grainDensity', caption: 'Density', unit: '/s', type: 'float',
          min: 0.5, max: 80, default: 12, step: 0.1, precision: 1,
          curve: 'exp', reactivity: 'live',
          mapping: { min: 4, equilibrium: 12, max: 40, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Grains born per second. With Size it sets the overlap, which is capped at 6.',
        },
        {
          key: 'grainSize', caption: 'Size', unit: 'ms', type: 'float',
          min: 20, max: 500, default: 120, step: 1, precision: 0,
          curve: 'exp', reactivity: 'live',
          mapping: { min: 40, equilibrium: 120, max: 400, curveLow: 'exp', curveHigh: 'exp' },
          description: 'How long each grain sounds: dust at the bottom, long smears at the top.',
        },
        {
          key: 'grainPitch', caption: 'Pitch', unit: 'st', type: 'float',
          min: -24, max: 24, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'db', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -12, equilibrium: 0, max: 7 },
          description: 'Each grain\'s transposition, in semitones, on top of the player\'s.',
        },
        {
          key: 'grainShape', caption: 'Shape', unit: '%', type: 'float',
          min: 5, max: 95, default: 50, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 15, equilibrium: 50, max: 85 },
          description: 'Where a grain\'s envelope peaks: sharp attacks low, soft swells high.',
        },
        {
          key: 'grainSpread', caption: 'Spread', unit: '%', type: 'float',
          min: 0, max: 100, default: 30, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 0, equilibrium: 30, max: 100 },
          description: 'How far each grain may pan from the centre.',
        },
      ],
    },
    {
      id: 'position',
      caption: 'Position',
      inline: true,
      enum: {
        param: 'grainHold',
        toggle: true,
        options: [
          { value: 'follow', text: 'Follow', caption: 'Follow: rides the playhead' },
          { value: 'hold', text: 'Hold', caption: 'Hold: stays at Position' },
        ],
      },
      params: [
        {
          key: 'grainHold', caption: 'Hold', type: 'enum', default: 'follow', reactivity: 'live',
          description: 'Follow: the grains read where the track plays. Hold: they read at Position while the track plays on.',
        },
        {
          key: 'grainPosition', caption: 'Position', unit: '%', type: 'float',
          min: 0, max: 100, default: 50, step: 0.1, precision: 1,
          curve: 'lin', reactivity: 'live',
          na: { param: 'grainHold', values: ['follow'], note: 'Hold only' },
          mapping: { min: 20, equilibrium: 50, max: 90 },
          description: 'Where in the track the grains read while held.',
        },
        {
          key: 'grainSpray', caption: 'Spray', unit: 'ms', type: 'float',
          min: 0, max: 1000, default: 40, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 5, equilibrium: 40, max: 600, curveLow: 'exp', curveHigh: 'exp' },
          description: 'Each grain starts up to this far either side of the reading point.',
        },
        {
          key: 'grainSeek', caption: 'Seek', unit: '×', type: 'float',
          min: -3, max: 3, default: 0, step: 0.01, precision: 2,
          curve: 'lin', display: 'db', reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -2, equilibrium: 0, max: 1 },
          description: 'Sends the reading point travelling on its own, added to the rate it rides.',
        },
        {
          key: 'grainReverse', caption: 'Reverse', unit: '%', type: 'float',
          min: 0, max: 100, default: 0, step: 1, precision: 0,
          curve: 'lin', reactivity: 'live',
          mapping: { min: 30, equilibrium: 0, max: 100 },
          description: 'The chance a grain plays its slice backwards.',
        },
      ],
    },
    {
      // The standard Output: Dry/wet (the track against the grains) over the instrument's Level.
      id: 'output',
      caption: 'Output',
      stack: true,
      params: [
        {
          key: 'mix', caption: 'Dry/wet', unit: '%', type: 'float', control: 'knob-s',
          // Mostly wet at first: a new Granular is heard as grains, with some of the track under them.
          min: 0, max: 100, default: 75, step: 0.01, precision: 0,
          curve: 'lin', display: null, reactivity: 'live',
          mapping: { min: 50, equilibrium: 0, max: 100 },
          description: 'Dry is the track as the player plays it, wet the grains.',
        },
        { ...player('level'), description: 'The instrument\'s level, after Dry/wet.' },
      ],
    },
  ],

  // No rails (the track is the plot, Position its handle in Hold): Density and Size above it, Pitch
  // and Dry/wet under it; the grains' box as a crosshair, Spray across and Spread up.
  screen: {
    rows: true, topLeft: 'grainDensity', topRight: 'grainSize', bottomLeft: 'grainPitch', bottomRight: 'mix',
    crosshairs: [{ x: 'grainSpray', y: 'grainSpread' }],
  },
  scene: 'granular',
  wetExport: false,

  render: 'host',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
