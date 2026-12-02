import { getCurrentLanguage, getT } from '../../../../i18n/index';
import { DIMENSION_IDS, RACK_ERRORS } from '../../../../rack';

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.presets.${key}`, { defaultValue, ...options }) as string;

/** Each rack rule a loaded rack can break, in words; layout rules no edit can break share one. */
const RULE_WORDS: Partial<Record<string, [key: string, text: string]>> = {
  [RACK_ERRORS.RACK_TOO_LONG]: ['ruleTooLong', 'it holds more modules than a dimension can'],
  [RACK_ERRORS.VISUAL_RACK_TOO_LONG]: ['ruleVisualTooLong', 'it holds more visual modules than a dimension can'],
  [RACK_ERRORS.MODULE_UNKNOWN]: ['ruleUnknown', "it has a module this version of Orbiters doesn't know"],
  [RACK_ERRORS.MODULE_WRONG_DOMAIN]: ['ruleDomain', 'a sound module sits among the visuals, or a visual among the sound'],
  [RACK_ERRORS.RACK_ORDER]: ['ruleOrder', 'its modules are out of order (notes, then one instrument, then effects)'],
  [RACK_ERRORS.INSTRUMENT_NOT_ALLOWED]: ['ruleInstrument', 'an instrument sits where only effects go'],
  [RACK_ERRORS.MIDI_NOT_ALLOWED]: ['ruleMidi', 'a MIDI effect sits where no instrument follows it'],
  [RACK_ERRORS.MIDI_TOO_MANY]: ['ruleMidiCount', 'it has more MIDI effects in a row than a dimension can'],
  [RACK_ERRORS.MIDI_NEEDS_NOTES]: ['ruleMidiNotes', 'a MIDI effect sits before an instrument that plays no notes'],
  [RACK_ERRORS.LANE_BUDGET]: ['ruleVoices', 'an instrument plays more voices than it can (Voices × Unison, with what the MIDI effects add)'],
  [RACK_ERRORS.AXIS_DOUBLE_CLAIM]: ['ruleAxisTwice', 'a parameter is driven by two axes'],
  [RACK_ERRORS.TOGGLE_DOUBLE_CLAIM]: ['ruleToggleTwice', 'a switch is flipped by two toggles'],
  [RACK_ERRORS.CROSS_CLAIM]: ['ruleCross', 'a parameter is driven by both an axis and a toggle'],
  [RACK_ERRORS.TRANSPORT_DOUBLE_CLAIM]: ['ruleTransport', 'a transport button has two toggles'],
  [RACK_ERRORS.CLIP_TOO_LONG]: ['ruleClip', 'a clip holds too many notes'],
  [RACK_ERRORS.DRUM_PATTERN_TOO_BIG]: ['ruleDrums', 'a drum pattern holds too many hits'],
  [RACK_ERRORS.CHANNEL_PLACE]: ['ruleChannel', 'a Channel is missing or out of place'],
  [RACK_ERRORS.BODY_AXES_PLACE]: ['ruleBodyAxes', "Body axes sits outside the head of the Star's first dimension"],
};
const BODY_WORDS: Record<string, [key: string, text: string]> = { world: ['world', 'World'], moon: ['moon', 'Moon'], star: ['star', 'Star'] };

/** `bodies.world.dimensions[1]…` → "World II"; null when the path names no body. */
function placeOf(path: string): string | null {
  const place = /^bodies\.(world|moon|star)(?:\.dimensions\[(\d)\])?/.exec(path);
  if (!place) return null;
  const [key, text] = BODY_WORDS[place[1]];
  const dimension = place[2] === undefined ? undefined : DIMENSION_IDS[Number(place[2])];
  return dimension ? `${tr(key, text)} ${dimension}` : tr(key, text);
}

/**
 * A refused rack's rules (`code@path message;…`, as the rack.replace precheck sends them) in words: each
 * rule once, with every place it breaks — "in World II and Moon I, a parameter is driven by two axes".
 */
export function rackRulesInWords(rules: string): string {
  const places = new Map<string, Set<string>>();
  for (const rule of rules.split(';').filter(Boolean)) {
    const at = rule.indexOf('@');
    const code = at < 0 ? rule : rule.slice(0, at);
    const [key, text] = RULE_WORDS[code] ?? ['ruleLayout', 'its bodies and dimensions are not laid out as an Orbiter is'];
    const words = tr(key, text);
    const where = places.get(words) ?? new Set<string>();
    const place = at < 0 ? null : placeOf(rule.slice(at + 1).split(' ')[0]);
    if (place) where.add(place);
    places.set(words, where);
  }
  const list = new Intl.ListFormat(getCurrentLanguage() || 'en', { type: 'conjunction' });
  return [...places].map(([words, where]) => {
    // A body named alone says nothing more once one of its dimensions is named.
    const named = [...where].filter((place) => ![...where].some((other) => other !== place && other.startsWith(`${place} `)));
    return named.length ? tr('ruleWhere', 'in {{where}}, {{rule}}', { where: list.format(named), rule: words }) : words;
  }).join('; ');
}
