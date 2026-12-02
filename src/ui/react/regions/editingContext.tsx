/**
 * @file src/ui/react/regions/editingContext.tsx
 * @description What an input surface is editing, as its title row names it: the body's glyph (the
 * view rail's), then the dimension's tag as the Studio's drawer names it ("EW:I", "MOON:II",
 * "STAR:III", dimensionTag). The roll adds its clip after it; the clip lanes name their World the same.
 * One owner, so every surface names a dimension the same way.
 */
import type { ReactNode } from 'react';

import { parseBusDimensionId } from '../../../audio/mainBus';
import { DIMENSION_IDS, dimensionTag, worldDimensionOf, type BodyKey, type DimensionId } from '../../../rack/constants';
import { BODY_GLYPH } from 'plantasia.space-design/react';

export interface EditingContext {
  /** "EW:I". */
  text: string;
  /** The body's glyph, as the view rail draws it: one element per body, never made per render. */
  icon: ReactNode;
}

const GLYPHS = new Map<BodyKey, ReactNode>();
function glyphOf(body: BodyKey): ReactNode {
  let glyph = GLYPHS.get(body);
  if (!glyph) {
    const Glyph = BODY_GLYPH[body];
    glyph = <Glyph size={14} />;
    GLYPHS.set(body, glyph);
  }
  return glyph;
}

/** A World dimension's engine id (`EW::I`, worldDimensionOf), a Moon's or the Star's (`moon:I`). */
function placeOf(dimensionId: string): { body: BodyKey; dimension: DimensionId } | null {
  const world = worldDimensionOf(dimensionId);
  if (world) return { body: 'world', dimension: world };
  const bus = parseBusDimensionId(dimensionId);
  return bus && (DIMENSION_IDS as readonly string[]).includes(bus.dimension) ? { body: bus.body, dimension: bus.dimension as DimensionId } : null;
}

/** The context a surface edits in this dimension; null for an id that names no body's dimension. */
export function editingContext(dimensionId: string | null | undefined): EditingContext | null {
  const place = dimensionId ? placeOf(dimensionId) : null;
  if (!place) return null;
  return { text: dimensionTag(place.body, place.dimension), icon: glyphOf(place.body) };
}
