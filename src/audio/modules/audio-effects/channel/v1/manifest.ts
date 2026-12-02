import { freezeManifest, type ModuleManifest } from '../../../schema';
import { SEND_DIMENSIONS, sendKey } from '../../../../../rack/constants';

// Channel — specs: ps-fe/planning/audio-modules/audio-effects/utility/DIMENSION_UTILITY.md (v2, the World
// channel) and MOON_CHANNEL.md (the Moon channel). Always last in each World and Moon dimension's rack: it
// can't be removed, moved or bypassed (the rack keeps it there). One module, two faces, as the body decides:
// in the World, Level, Solo, Mute and one send per Moon dimension that is on, taken Pre or Post Level; in the
// Moon, Level, Pan, Solo and Mute (the Moon only returns to the Star). Its sound is the engine's own gains around
// the dimension's chain (`render: 'engine'`). Everything else is a module's: saved, mapped, a capability.

/** The floor every level here reads as Off (−∞). */
export const OFF_DB = -60;

/** The Moon dimensions a send can go to, and its parameter key (`sendI`): the record's (rack/constants). */
export { SEND_DIMENSIONS, sendKey };

const sendParam = (dimension: string) => ({
  key: sendKey(dimension), caption: `Send Moon ${dimension}`, unit: 'dB', type: 'float' as const,
  min: OFF_DB, max: 6, default: OFF_DB, step: 1, precision: 0, curve: 'lin' as const, display: null, reactivity: 'live' as const, control: 'knob-s' as const,
  // From the bottom: Off reads empty (a range across 0 would centre it).
  knob: { origin: 'start' as const, detent: 0.03, marks: [0] },
  mapping: { min: OFF_DB, equilibrium: -24, max: 0 },
  description: `How much of this dimension goes to the Moon's dimension ${dimension}. Off by default: the Moon hears nothing until a send is up.`,
});

export const MODULE_MANIFEST = freezeManifest({
  id: 'ps.channel',
  version: '1.0.0',
  domain: 'sound',
  kind: 'effect',
  type: 'Channel',
  label: null,

  groups: [
    {
      id: 'level',
      caption: 'Level and sends',
      // In one row, in the order the screen beside it draws its wire (a channel strip's): S (Solo) over M
      // (Mute), then Level, then Pan (the Moon) beside it, then Pre/Post and the sends (the World), each a
      // trim of its own. Level and Pan at 64 px, the sends at 38: two equal levels, no primary.
      columns: [['solo', 'mute'], ['level'], ['pan'], ['tap'], ...SEND_DIMENSIONS.map((dimension) => [sendKey(dimension)])],
      enums: [
        {
          param: 'solo', toggle: true, enable: true,
          options: [
            { value: 'off', text: 'S', caption: 'Solo · off' },
            { value: 'on', text: 'S', caption: 'Solo · on: only this dimension of its body (and what feeds it) is heard; a Moon Solo silences the World in the mix, a World Solo keeps its share in the Moon. ⌘-click: this one only' },
          ],
        },
        {
          param: 'mute', toggle: true, enable: true,
          options: [
            { value: 'off', text: 'M', caption: 'Mute · off' },
            { value: 'on', text: 'M', caption: 'Mute · on: this dimension is silent, its sends too' },
          ],
        },
        {
          param: 'tap', toggle: true,
          options: [
            { value: 'post', text: 'Post', caption: 'Sends · Post: taken after Level (Level turns them down too)' },
            { value: 'pre', text: 'Pre', caption: 'Sends · Pre: taken before Level (Level doesn\'t change them)' },
          ],
        },
      ],
      params: [
        {
          key: 'tap', caption: 'Pre · Post', type: 'enum', default: 'post', reactivity: 'live',
          description: 'Where the sends are taken: Pre, before Level (turn Level down and the Moon keeps ringing); Post, after Level.',
        },
        {
          key: 'solo', caption: 'Solo', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Plays only this dimension of its body (and what feeds it); in the World with its sends. The other body keeps playing. Saved with the Orbiter; a toggle can flip it.',
        },
        {
          key: 'mute', caption: 'Mute', type: 'enum', default: 'off', reactivity: 'live',
          description: 'Silences this dimension: its output and its sends to the Moon, soloed or not. Saved with the Orbiter; a toggle can flip it.',
        },
        {
          key: 'level', caption: 'Level', unit: 'dB', type: 'float',
          min: OFF_DB, max: 6, default: 0, step: 1, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'start', detent: 0.03, marks: [0] },
          mapping: { min: -24, equilibrium: 0, max: 6 },
          description: 'This dimension\'s output: into the next dimension in series, into its body\'s sum when it is last. Off at the bottom mutes it.',
        },
        {
          key: 'pan', caption: 'Pan', type: 'float',
          min: -50, max: 50, default: 0, step: 1, precision: 0, curve: 'lin', display: null, reactivity: 'live',
          knob: { origin: 'center' },
          mapping: { min: -50, equilibrium: 0, max: 50 },
          description: 'Where this Moon dimension\'s return sits, left to right. In series, the dimensions after it hear it panned.',
        },
        ...SEND_DIMENSIONS.map(sendParam),
      ],
    },
  ],

  scene: null,
  render: 'engine',
} satisfies ModuleManifest);

export default MODULE_MANIFEST;
