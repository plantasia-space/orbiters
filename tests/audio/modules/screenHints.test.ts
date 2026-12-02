// Every control a screen's places name says what it does: its hint is the parameter's description.
import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { listParams, isNumberParam } from '../../../src/audio/modules/schema';
import { screenControls } from '../../../src/audio/modules/screenControls';

describe('screen controls\' hints', () => {
  it('every parameter a screen place names has a description, so its corner or axis has a hint', () => {
    const missing: string[] = [];
    for (const definition of MODULE_CATALOG.list()) {
      const places = definition.manifest.screen;
      if (!places) continue;
      const names = [places.topLeft, places.topRight, places.bottomLeft, places.bottomRight,
        ...(places.crosshairs ?? []).flatMap((pair) => [pair.x, pair.y])].filter((name): name is string => !!name);
      const params = listParams(definition.manifest).map(({ param }) => param);
      for (const name of names) {
        // A slot names every parameter that may stand in it.
        const named = params.filter((param) => param.key === name || (isNumberParam(param) && param.slot === name));
        for (const param of named) if (!param.description) missing.push(`${definition.manifest.type}: ${param.key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('a corner and an axis carry the hint', () => {
    const definition = MODULE_CATALOG.list().find((d) => d.manifest.type === 'Arpeggiator')!;
    const values = Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default as number | string]));
    const built = screenControls(definition, values, {}, (_p, v) => String(v), (p) => p.caption ?? p.key)!;
    const corners = Object.values(built.corners ?? {});
    expect(corners.length).toBeGreaterThan(0);
    expect(corners.every((corner) => !!corner?.hint)).toBe(true);
    expect(built.crosshairs?.every((c) => !!c.x.hint && !!c.y.hint)).toBe(true);
  });
});
