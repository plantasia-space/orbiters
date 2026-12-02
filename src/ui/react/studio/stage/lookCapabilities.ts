/**
 * @file src/ui/react/studio/stage/lookCapabilities.ts
 * @description The Orbiter's look as capabilities, registered with the stage's: the Panel's theme
 * (`look.setTheme`), a colour or a font of its own or back to the theme (`look.setColor`,
 * `look.setFont`), and tying or untying a dimension's Panel (`look.tie`). (The Ring is a module of
 * a World dimension's visual rack: the `visual.*` capabilities edit it.) Every one names the body and dimension it edits from: the edit lands where that
 * dimension's part lives, its own copy when untied, else the tied look every tied dimension shows.
 * All reversible document edits; a colour drag is many `preview` calls and one
 * `commit`, one undo step.
 */
import type { CapabilityDescriptor, InvokeMeta, JsonSchema } from 'plantasia.space-orchidea/capabilities';
import {
  LOOK_COLORS,
  LOOK_FONTS,
  LOOK_PARTS,
  isUntied,
  lookOf,
  withLookPart,
  withTie,
  type LookColor,
  type LookFont,
  type LookPart,
  type RackRecord,
} from '../../../../rack';
import { isLookColor, isLookTheme, lookFont } from '../../../../visual/lookTheme';
import { BODIES, DIMENSIONS, bodyOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';

interface LookHost {
  getRack: () => Rack;
  setRack: (rack: Rack) => void;
  markDirty: () => void;
}

interface Where {
  body: BodyKey;
  dimension: DimensionId;
}

// Each descriptor's args are its own shape, checked by its schema (as the stage's descriptors).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Descriptor = CapabilityDescriptor<Record<string, unknown>, any>;

const WHERE: Record<string, JsonSchema> = {
  body: { type: 'string', enum: [...BODIES] },
  dimension: { type: 'string', enum: [...DIMENSIONS] },
};
const COLOR_VALUE: JsonSchema = { type: 'string', nullable: true, pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' };

const record = (rack: Rack) => rack as unknown as RackRecord;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function createLookCapabilities({ getRack, setRack, markDirty }: LookHost) {
  /** The look drag in progress (`body.dimension.what`), or null. */
  let turning: string | null = null;

  const there = ({ body, dimension }: Where) => !!bodyOf(getRack(), body)?.dimensions.some((d) => d.id === dimension);
  const shown = ({ body, dimension }: Where) => lookOf(record(getRack()), body, dimension);

  /** Write one part where the dimension's lives, as an edit of the turn `key` (`preview` keeps it open). */
  const writePart = <P extends LookPart>(where: Where, part: P, value: RackRecord['look'][P], key: string, meta?: InvokeMeta) => {
    if (turning !== key && sameJson(shown(where)[part], value)) return;
    turning = meta?.mode === 'preview' ? key : null;
    setRack(withLookPart(record(getRack()), where.body, where.dimension, part, value) as unknown as Rack);
    if (!turning) markDirty();
  };

  /** A precheck's verdict: refused for `reason`, else whether it changes anything (a turn under way always does). */
  const verdict = (reason: string | null, key: string | null, changes: boolean) =>
    reason ? { ok: false, reason } : { ok: true, willMutate: (key !== null && turning === key) ? false : changes };

  const descriptors: Descriptor[] = [
    {
      name: 'look.setTheme',
      kind: 'mutation',
      description:
        "Pick the Panel's theme for a dimension's look: it sets the title and body fonts and the primary, secondary and accent C colours, except the ones the look has of its own. `theme` is a theme catalog id; null is the default theme. Edits the tied look unless the dimension's Panel is untied. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'theme'],
        properties: { ...WHERE, theme: { type: 'string', nullable: true, maxLength: 64 } },
      },
      reversible: true,
      precheck: ({ theme, ...where }: Where & { theme: string | null }) => {
        if (!there(where)) return verdict('noDimension', null, false);
        if (theme !== null && !isLookTheme(theme)) return verdict('unknownTheme', null, false);
        return verdict(null, null, shown(where).panel.theme !== theme);
      },
      execute: ({ theme, ...where }: Where & { theme: string | null }) => {
        turning = null;
        writePart(where, 'panel', { ...shown(where).panel, theme }, 'theme');
      },
    },
    {
      name: 'look.setColor',
      kind: 'mutation',
      description:
        "Give a dimension's Panel look a colour of its own (`#rrggbb`), or null to follow the theme again. `color`: primary, secondary or highlight (the selected / active colour). A drag is many `preview` calls and one `commit`: one undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'color', 'value'],
        properties: { ...WHERE, color: { type: 'string', enum: [...LOOK_COLORS] }, value: COLOR_VALUE },
      },
      reversible: true,
      precheck: ({ color, value, ...where }: Where & { color: LookColor; value: string | null }) => {
        if (!there(where)) return verdict('noDimension', null, false);
        if (!LOOK_COLORS.includes(color)) return verdict('unknownColor', null, false);
        if (value !== null && !isLookColor(value)) return verdict('badColor', null, false);
        const key = `${where.body}.${where.dimension}.color.${color}`;
        return verdict(null, key, (shown(where).panel.colors[color] ?? null) !== (value?.toLowerCase() ?? null));
      },
      execute: ({ color, value, ...where }: Where & { color: LookColor; value: string | null }, _ctx: unknown, meta: InvokeMeta) => {
        const panel = shown(where).panel;
        const { [color]: _old, ...colors } = panel.colors;
        writePart(where, 'panel', { ...panel, colors: value === null ? colors : { ...colors, [color]: value.toLowerCase() } }, `${where.body}.${where.dimension}.color.${color}`, meta);
      },
    },
    {
      name: 'look.setFont',
      kind: 'mutation',
      description:
        "Give a dimension's Panel look a font of its own, by font catalog id, or null to follow the theme again. `font`: title or body. The I / II / III numerals always use the tied look's title font. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'font', 'value'],
        properties: { ...WHERE, font: { type: 'string', enum: [...LOOK_FONTS] }, value: { type: 'string', nullable: true, maxLength: 64 } },
      },
      reversible: true,
      precheck: ({ font, value, ...where }: Where & { font: LookFont; value: string | null }) => {
        if (!there(where)) return verdict('noDimension', null, false);
        if (!LOOK_FONTS.includes(font)) return verdict('unknownFont', null, false);
        if (value !== null && !lookFont(value)) return verdict('unknownFont', null, false);
        return verdict(null, null, (shown(where).panel.fonts[font] ?? null) !== value);
      },
      execute: ({ font, value, ...where }: Where & { font: LookFont; value: string | null }) => {
        turning = null;
        const panel = shown(where).panel;
        const { [font]: _old, ...fonts } = panel.fonts;
        writePart(where, 'panel', { ...panel, fonts: value === null ? fonts : { ...fonts, [font]: value } }, 'font');
      },
    },
    {
      name: 'look.tie',
      kind: 'mutation',
      description:
        "Tie or untie a dimension's Panel (`part`: `panel`). Untied, the dimension keeps its own copy of that part, starting from the tied one; tied again, its own copy is dropped and it shows the tied one. One undo step.",
      inputSchema: {
        type: 'object',
        required: ['body', 'dimension', 'part', 'tied'],
        properties: { ...WHERE, part: { type: 'string', enum: [...LOOK_PARTS] }, tied: { type: 'boolean' } },
      },
      reversible: true,
      precheck: ({ part, tied, ...where }: Where & { part: LookPart; tied: boolean }) => {
        if (!there(where)) return verdict('noDimension', null, false);
        if (!LOOK_PARTS.includes(part)) return verdict('unknownPart', null, false);
        return verdict(null, null, isUntied(record(getRack()), where.body, where.dimension, part) === tied);
      },
      execute: ({ part, tied, ...where }: Where & { part: LookPart; tied: boolean }) => {
        turning = null;
        const before = getRack();
        const next = withTie(record(before), where.body, where.dimension, part, tied);
        if (next === record(before)) return;
        setRack(next as unknown as Rack);
        markDirty();
      },
    },
  ];

  return {
    descriptors,
    /** History moved or the document was replaced: the next move starts a new turn. */
    endTurn: () => {
      turning = null;
    },
  };
}
