import { MODULE_MANIFEST, axesGroup, type AxisKnob } from './manifest';
import { rackToDegrees } from '../../../axisMapping';
import type { ModuleDefinition } from '../../../schema';
import type { DimensionId } from '../../../../../rack/constants';

export { bodyAxisKey, parseBodyAxisKey, type AxisKnob } from './manifest';

const degrees = (value: number) => `${Math.round(rackToDegrees(value))}°`;

/** The module definition (MODULE_DESIGN_STANDARD.md §9). */
export const bodyAxesModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  // Each knob reads in degrees, as the stage's axes do.
  formats: Object.freeze(Object.fromEntries(MODULE_MANIFEST.groups.flatMap((g) => g.params.map((p) => [p.key, degrees])))),
});

export default bodyAxesModule;

const kept = new Map<string, ModuleDefinition>();

/** How Body axes lays out in a drawer: its knob, and the most rows a group holds (the rest at their right). */
export type AxesLayout = { knob: AxisKnob; rows: number };

/**
 * Body axes as the drawer shows it: the World's and the Moon's axes side by side, a row per dimension
 * that is on with X Y Z across (up to three each, so up to eighteen knobs), laid out as `layout` says:
 * rows that don't fit the drawer go at the right of the others, in the body's group.
 */
export function bodyAxesPanel(world: readonly DimensionId[], moon: readonly DimensionId[], layout: AxesLayout = { knob: 'knob-s', rows: 3 }): ModuleDefinition {
  const id = `${world.join(',')}|${moon.join(',')}|${layout.knob}|${layout.rows}`;
  const hit = kept.get(id);
  if (hit) return hit;
  const groups = [
    ...(world.length ? [axesGroup('world', world, layout.knob, layout.rows)] : []),
    ...(moon.length ? [axesGroup('moon', moon, layout.knob, layout.rows)] : []),
  ];
  const definition = Object.freeze({ ...bodyAxesModule, manifest: { ...MODULE_MANIFEST, groups } }) as unknown as ModuleDefinition;
  kept.set(id, definition);
  return definition;
}

/** A row of 64 px knobs, px: its caption, the knob and the value under it (measured in the drawer). */
const ROW_64 = 100;
/** What the drawer keeps from the rows: the panel's header, the group's title and the padding (measured: three rows need 378). */
const PANEL_CHROME = 78;
/** A row of 38 px knobs, px, and what the drawer keeps from them (measured in the smallest drawer: two rows fit it, a third doesn't). */
const ROW_38 = 82;
const PANEL_CHROME_38 = 60;

/**
 * How Body axes lays out in a drawer `drawerHeight` px tall with `rows` rows (the most dimensions on in
 * one body): 64 px knobs when the rows fit, else the 38 px trim; and the rows of 38 px that fit, the
 * rest going at their right (the smallest drawer holds two).
 */
export function axesLayoutFor(drawerHeight: number, rows: number): AxesLayout {
  if (rows * ROW_64 + PANEL_CHROME <= drawerHeight) return { knob: 'knob', rows: Math.max(1, rows) };
  return { knob: 'knob-s', rows: Math.max(1, Math.min(rows, Math.floor((drawerHeight - PANEL_CHROME_38) / ROW_38))) };
}
