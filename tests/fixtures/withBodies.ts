/**
 * A rack (or a Studio document) with a Moon and a Star, each its I on and empty: what the tests of the
 * Moon's and the Star's behaviour start from, now that an Orbiter is the World alone until its author
 * adds them.
 */
import { emptyBody } from '../../src/rack/bodies';
import { normalizeRack } from '../../src/rack/normalize';
import { emptyStudioDoc } from '../../src/ui/react/studio/session/studioSession';

export function withBodies<R>(rack: R): R {
  const source = rack as unknown as { bodies: Record<string, unknown> };
  return normalizeRack({
    ...source,
    bodies: { ...source.bodies, moon: source.bodies.moon ?? emptyBody(), star: source.bodies.star ?? emptyBody() },
  }) as unknown as R;
}

export function docWithBodies(name = '') {
  const doc = emptyStudioDoc(name);
  return { ...doc, rack: withBodies(doc.rack) };
}
