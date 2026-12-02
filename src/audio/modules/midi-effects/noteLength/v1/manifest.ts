import { freezeManifest, type ModuleManifest, type NotApplicable } from '../../../schema';
import { FIRST_BEAT_VALUE, NOTE_VALUES, noteValueIndex } from '../../../../notes/timing';
import { DECAY_MAX, DEFAULT_RATE } from './lengths';

/**
 * Note Length (ps.noteLength): gives each note a new length (Played, Time, Sync × Gate × Key scale),
 * strikes notes on key-up (Key up, velocity × Decay), or holds them until a new chord (Latch). It
 * never moves a key, and adds no lanes. SPEC: ps-fe/planning/audio-modules/midi-effects/noteLength/SPEC.md.
 * Its screen is Lengths (screen.ts).
 */

/** Latch holds every note: on, under Key down. */
const LATCHED: NotApplicable = Object.freeze({ param: 'latch', values: ['on'], and: { trigger: ['down'] }, note: 'Latch holds every note' });

export const MODULE_MANIFEST = /*#__PURE__*/ freezeManifest({
  id: 'ps.noteLength',
  version: '1.0.0',
  domain: 'sound',
  kind: 'midi',
  type: 'Note length',
  label: null,

  groups: [
    {
      id: 'length',
      hero: 'rate',
      caption: 'Length',
      enum: {
        param: 'length',
        options: [
          { value: 'played', text: 'Played', caption: 'Length · As played: the note keeps its played length (Gate can lengthen it)' },
          { value: 'time', text: 'Time', caption: 'Length · Time: every note lasts the same time, in ms' },
          { value: 'sync', text: 'Sync', caption: 'Length · Sync: every note lasts a note value on the tempo' },
        ],
      },
      params: [
        {
          key: 'length', caption: 'Length', type: 'enum', default: 'played', reactivity: 'live',
          description: 'How long each note lasts: as played, a fixed time, or a note value on the tempo. Each note keeps the rules it began with.',
        },
        {
          key: 'rate', caption: 'Time', type: 'int', control: 'stepped',
          min: FIRST_BEAT_VALUE, max: NOTE_VALUES.length - 1, default: DEFAULT_RATE, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          slot: 'time', when: { length: ['sync'] }, na: LATCHED,
          mapping: { min: noteValueIndex('1/4'), equilibrium: DEFAULT_RATE, max: noteValueIndex('1/32') },
          description: 'Every note lasts this note value on the tempo: straight, dotted and triplet.',
        },
        {
          key: 'timeMs', caption: 'Time', unit: 'ms', type: 'float',
          min: 1, max: 4000, default: 250, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
          slot: 'time', when: { length: ['played', 'time'] },
          na: [{ param: 'length', values: ['played'], note: 'As played: the played length' }, LATCHED],
          mapping: { min: 1000, equilibrium: 250, max: 30, curveLow: 'log', curveHigh: 'log' },
          description: 'Every note lasts this long, however long its key is held.',
        },
        {
          key: 'gate', caption: 'Gate', unit: '%', type: 'int',
          min: 1, max: 400, default: 100, step: 1, precision: 0, curve: 'exp', reactivity: 'live',
          knob: { origin: 'center', originValue: 100, marks: [100], detent: 0.015 },
          na: LATCHED,
          mapping: { min: 25, equilibrium: 100, max: 300, curveLow: 'log', curveHigh: 'log' },
          description: 'A share of the length: 50 % halves it, 200 % doubles it. As played, under 100 % changes nothing (the key-up can\'t be seen coming).',
        },
      ],
    },
    {
      id: 'shape',
      caption: 'Shape',
      params: [
        {
          key: 'keyScale', caption: 'Key scale', unit: '%', type: 'int', display: 'signed',
          min: -100, max: 100, default: 0, step: 1, precision: 0, curve: 'lin', reactivity: 'live',
          knob: { origin: 'center', detent: 0.02 },
          na: [{ param: 'length', values: ['played'], note: 'Only with a Time or Sync length' }, LATCHED],
          mapping: { min: -100, equilibrium: 0, max: 100 },
          description: 'Low keys longer (+) or shorter (−): at +100 %, two octaves under C3 lasts twice as long, two over it half.',
        },
        {
          key: 'decay', caption: 'Decay', unit: 's', type: 'float',
          min: 0.05, max: DECAY_MAX, default: DECAY_MAX, step: 0.01, precision: 2, curve: 'exp', reactivity: 'live',
          na: { param: 'trigger', values: ['down'], note: 'Only with Key up' },
          mapping: { min: 0.3, equilibrium: DECAY_MAX, max: DECAY_MAX, curveLow: 'log' },
          description: 'Key up: the longer a key was held, the quieter its note, silent past this time. At the top, ∞: the played velocity.',
        },
      ],
    },
    {
      id: 'trigger',
      caption: 'Trigger',
      enums: [
        {
          param: 'trigger', toggle: true, big: true,
          options: [
            { value: 'down', text: 'Down', caption: 'Trigger · Key down: a note sounds when its key goes down' },
            { value: 'up', text: 'Up', caption: 'Trigger · Key up: a note sounds when its key is released' },
          ],
        },
        {
          param: 'latch', toggle: true, enable: true, big: true,
          options: [
            { value: 'off', text: 'Latch', caption: 'Latch · off', na: { param: 'trigger', values: ['up'], note: 'Key down only' } },
            { value: 'on', text: 'Latch', caption: 'Latch · on: notes hold until a new chord starts', na: { param: 'trigger', values: ['up'], note: 'Key down only' } },
          ],
        },
      ],
      params: [
        {
          key: 'trigger', caption: 'Trigger', type: 'enum', default: 'down', reactivity: 'live',
          description: 'When a note sounds: as its key goes down, or when it is released.',
        },
        {
          key: 'latch', caption: 'Latch', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Notes hold after their keys are released, until a new chord starts. Key down only.',
        },
      ],
    },
  ],

  // No rails (the notes run along time): the corners are the captions.
  screen: { rows: true, topLeft: 'length', topRight: 'time', bottomLeft: 'gate', bottomRight: 'decay' },
  scene: null,
  wetExport: false,

  render: 'faust',
  dsp: {
    file: 'noteLength.dsp',
    controls: { length: 'length', timeMs: 'timeMs', rate: 'rate', gate: 'gate', keyScale: 'keyScale', decay: 'decay', trigger: 'trigger', latch: 'latch' },
  },
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
