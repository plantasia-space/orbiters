/**
 * @file src/ui/react/studio/sound/bodyMenu.ts
 * @description What a Channel's right-click (and the Main mix's) offers to add or remove, the same on
 * every one of them, grouped by body in the rail's order (Star, Moon, World): each body added or
 * removed, and each body's next dimension added and its last one removed (the World's I stays, a
 * Moon's or Star's I goes with the body).
 */
import { BODY_ORDER } from 'plantasia.space-design/react';
import { DIMENSIONS, type BodyKey, type DimensionId } from '../rack/stageRack';

export interface BodyMenuItem {
  body: BodyKey;
  action: 'addBody' | 'removeBody' | 'addDimension' | 'removeDimension';
  dimension?: DimensionId;
}

/** Each body's dimensions that are on; null for a body the Orbiter doesn't have. */
export type BodiesOn = Readonly<Record<BodyKey, readonly DimensionId[] | null>>;

const next = (on: readonly DimensionId[]) => (on.length ? DIMENSIONS.find((id) => !on.includes(id)) : undefined);
const last = (on: readonly DimensionId[]) => (on.length > 1 ? on.at(-1) : undefined);

/** One body's dimensions: the next one on, the last one off (never its I). */
function dimensionItems(body: BodyKey, on: readonly DimensionId[]): BodyMenuItem[] {
  const add = next(on);
  const remove = last(on);
  return [
    ...(add ? [{ body, action: 'addDimension' as const, dimension: add }] : []),
    ...(remove ? [{ body, action: 'removeDimension' as const, dimension: remove }] : []),
  ];
}

/** The menu's groups, in the rail's order. */
export function bodyMenuOf(on: BodiesOn): BodyMenuItem[][] {
  const groups: Record<BodyKey, BodyMenuItem[]> = {
    world: dimensionItems('world', on.world ?? []),
    moon: [],
    star: [],
  };
  for (const body of ['star', 'moon'] as const) {
    const bodyOn = on[body];
    groups[body] = bodyOn ? [...dimensionItems(body, bodyOn), { body, action: 'removeBody' }] : [{ body, action: 'addBody' }];
  }
  return BODY_ORDER.map((body) => groups[body]).filter((group) => group.length > 0);
}
