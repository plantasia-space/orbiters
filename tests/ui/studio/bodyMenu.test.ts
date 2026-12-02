/**
 * The add / remove menu: grouped by body in the rail's order (Star, Moon, World), the same everywhere,
 * never removing the World's I nor a Moon's or Star's I but with its body.
 */
import { describe, expect, it } from 'vitest';

import { bodyMenuOf } from '../../../src/ui/react/studio/sound/bodyMenu';

const flat = (groups: ReturnType<typeof bodyMenuOf>) =>
  groups.map((group) => group.map((i) => `${i.action}:${i.body}${i.dimension ? `:${i.dimension}` : ''}`));

describe('the add / remove menu', () => {
  it('the World alone offers the Star, the Moon, then its own next dimension', () => {
    const groups = bodyMenuOf({ world: ['I'], moon: null, star: null });
    expect(flat(groups)).toEqual([['addBody:star'], ['addBody:moon'], ['addDimension:world:II']]);
  });

  it('is the same on every Channel and the Main mix, each body its dimensions then its removal', () => {
    const on = { world: ['I', 'II'], moon: ['I'], star: ['I', 'II'] } as const;
    const expected = [
      ['addDimension:star:III', 'removeDimension:star:II', 'removeBody:star'],
      ['addDimension:moon:II', 'removeBody:moon'],
      ['addDimension:world:III', 'removeDimension:world:II'],
    ];
    expect(flat(bodyMenuOf(on))).toEqual(expected);
  });
});
