/**
 * The Frequency shifter as a module: a valid effect in the catalog that loads as a bypass and turns
 * wet on a Moon; the symmetric-log taper as a parameter curve of its own (never a mapping curve);
 * the formats, words and tooltips the design gives; and the Phasor within its picture budget in
 * every state, at every width and clock time.
 */
import { describe, it, expect } from 'vitest';
import frequencyShifterModule from '../../../../src/audio/modules/audio-effects/frequencyShifter/latest';
import {
  frequencyShifterScreen, msText, phasorScene, rateText, shiftSide, shiftState, shiftText, spreadText,
  shiftNumber,
} from '../../../../src/audio/modules/audio-effects/frequencyShifter/v1/screen';
import { isNumberParam, validateDefinition, validateManifest, type NumberParam, type ParamValues } from '../../../../src/audio/modules/schema';
import { moonParams } from '../../../../src/audio/modules/sections';
import { MODULE_CATALOG } from '../../../../src/audio/modules/catalog';
import { MODULE_DOCS } from '../../../../src/audio/modules/docsLinks';
import { CURVES, PARAM_CURVES } from '../../../../src/rack/constants';
import { along } from '../../../../src/ui/react/regions/crossMonitorModel';
import { solid } from '../../../../src/audio/modules/screenKit';

const { manifest } = frequencyShifterModule;
const params = manifest.groups.flatMap((group) => group.params);
const DEFAULTS: ParamValues = Object.fromEntries(params.map((param) => [param.key, param.default]));
const MOON: ParamValues = { ...DEFAULTS, mix: 100 };
const param = (key: string) => params.find((p) => p.key === key) as NumberParam;

/** Paths the screen merges its scene into (one per look) and its items: the picture budget. */
const budget = (scene: readonly Record<string, unknown>[]) => ({
  items: scene.length,
  paths: new Set(scene.map((item) => JSON.stringify([item.ink, item.fill, item.w, item.op, item.fillOp, item.dash]))).size,
});

describe('the Frequency shifter module', () => {
  it('is a valid effect in the catalog, with a docs page', () => {
    expect(validateDefinition(frequencyShifterModule).errors).toEqual([]);
    expect(MODULE_CATALOG.get('ps.frequencyShifter')?.kind).toBe('effect');
    expect(MODULE_DOCS['ps.frequencyShifter']).toBe('frequency-shifter');
  });

  it('loads as a bypass at Shift +50 Hz, Sync off, 120 ms; on a Moon it starts fully wet and leaves the band under Low cut out', () => {
    expect(DEFAULTS).toMatchObject({ shift: 50, spread: 0, lowCut: 20, sync: 'off', timeMs: 120, rate: 5, feedback: 0, mix: 0, trim: 0 });
    expect(rateText(5)).toBe('1/8');
    expect(moonParams(manifest)).toEqual({ mix: 100 });
    expect(manifest.context).toEqual([{ key: 'wetOnly', from: 'body', values: { world: 0, moon: 1, star: 0 } }]);
    expect(manifest.scene).toBe('pitch');
  });

  it('every parameter has a tooltip, and every default mapping rests on its default', () => {
    for (const p of params) {
      expect(p.description, p.key).toBeTruthy();
      if (isNumberParam(p) && p.mapping?.equilibrium !== undefined) expect(p.mapping.equilibrium, p.key).toBe(p.default);
    }
  });

  it('Shift and Spread take the symmetric-log taper; it is a parameter curve only, never a mapping curve', () => {
    expect(param('shift')).toMatchObject({ curve: 'symlog', knee: 10 });
    expect(param('spread')).toMatchObject({ curve: 'symlog', knee: 10 });
    expect(PARAM_CURVES).toContain('symlog');
    expect(CURVES).not.toContain('symlog');
    const withParam = (patch: Partial<NumberParam>) => ({
      ...manifest,
      groups: [{ ...manifest.groups[0], params: [{ ...manifest.groups[0].params[0], ...patch }, ...manifest.groups[0].params.slice(1)] }, ...manifest.groups.slice(1)],
    });
    const codes = (m: unknown) => validateManifest(m).errors.map((e) => e.path);
    expect(codes(withParam({ knee: undefined }))).toContain('groups[0].params[0].knee');
    expect(codes(withParam({ curve: 'lin' }))).toContain('groups[0].params[0].knee');
    expect(codes(withParam({ curve: 'exp', knee: undefined }))).toContain('groups[0].params[0].curve');
    expect(codes(withParam({ mapping: { min: -50, equilibrium: 50, max: 800, curveHigh: 'symlog' as never } }))).toContain('groups[0].params[0].mapping.curveHigh');
  });

  it('the cross monitor places a value on the taper: +50 Hz sits 29 % up the knob\'s right half, not 1 %', () => {
    const shift = param('shift');
    const mapping = { min: -5000, max: 5000 } as never;
    expect(along(mapping, shift, 0)).toBeCloseTo(0.5, 9);
    expect((along(mapping, shift, 50) - 0.5) * 2).toBeCloseTo(Math.log(6) / Math.log(501), 9);
    expect(along(mapping, shift, -5000)).toBe(0);
  });

  it('reads its values as the design does, the unit after the value', () => {
    expect([shiftText(50), shiftText(-1200), shiftText(0.35), shiftText(0), shiftText(4.21)]).toEqual(['+50 Hz', '−1.20 kHz', '+0.35 Hz', '0.00 Hz', '+4.2 Hz']);
    expect([spreadText(0), spreadText(12), spreadText(0.35)]).toEqual(['0 Hz', '12 Hz', '0.35 Hz']);
    expect([msText(120), msText(1000)]).toEqual(['120 ms', '1.00 s']);
    // The screen's number: hertz up to 999, then kilohertz with its k.
    expect([shiftNumber(1), shiftNumber(999), shiftNumber(1000), shiftNumber(-1200)]).toEqual(['1', '999', '1.0k', '-1.2k']);
    expect([shiftSide(50), shiftSide(-3), shiftSide(0)]).toEqual(['Up', 'Down', '']);
    expect(frequencyShifterModule.formats.lowCut(20)).toBe('Off');
  });
});

describe('the Phasor', () => {
  it('names the shift as the design says', () => {
    const label = (values: ParamValues) => frequencyShifterScreen(values).stateLabel;
    expect(label(DEFAULTS)).toBe('Dry · 0 %');
    expect(frequencyShifterScreen(DEFAULTS).state).toBe('neutral');
    expect(label(MOON)).toBe('Up · Metallic');
    expect(label({ ...MOON, shift: 3 })).toBe('Up · Beating');
    expect(label({ ...MOON, shift: -1200 })).toBe('Down · Clang');
    expect(label({ ...MOON, shift: 0, spread: 20 })).toBe('Wide');
    expect(label({ ...MOON, shift: 0 })).toBe('Still');
    expect(frequencyShifterScreen(MOON, { bypassed: true }).stateLabel).toBe('Bypassed');
  });

  it('reads Shift (the number), then what it does to an A, or the band kept dry', () => {
    expect(frequencyShifterScreen(MOON).readouts).toEqual([{ label: 'Shift', value: '+50 Hz', tone: 'accent' }, { label: 'A', value: '220 → 270 Hz' }]);
    expect(frequencyShifterScreen({ ...MOON, spread: 60 }).readouts?.[1]).toEqual({ label: 'A', value: '220 → 300 / 240 Hz' });
    expect(frequencyShifterScreen({ ...MOON, shift: 2 }).readouts?.[1]).toEqual({ label: 'A', value: '220 → 222.0 Hz' });
    expect(frequencyShifterScreen({ ...MOON, lowCut: 200 }).readouts?.[1]).toEqual({ label: 'Dry under', value: '200 Hz' });
  });

  it('draws the true solids: a dodecahedron of 30 edges round an icosahedron of 30', () => {
    expect(solid('dodeca', 1, 0).items).toHaveLength(30);
    expect(solid('ico', 1, 0).items).toHaveLength(30);
  });

  it('stays within 12 paths and 120 items at its busiest, at any width and clock time', () => {
    const cases: ParamValues[] = [
      DEFAULTS, MOON, { ...MOON, shift: -1200, spread: 200, feedback: 95, lowCut: 300 }, { ...MOON, shift: 5000, spread: 1000, feedback: 95, sync: 'on' },
      { ...MOON, shift: 0, spread: 20 }, { ...MOON, shift: -0.5, feedback: 60, timeMs: 1 }, { ...DEFAULTS, lowCut: 1000, feedback: 95, spread: 40 },
    ];
    for (const values of cases) {
      for (const half of [0.7, 1.05, 1.9]) {
        for (const t of [null, 0, 1.3, 7.7, 41.1]) {
          const { items, paths } = budget(phasorScene(shiftState(values), half, t) as never);
          expect(items, JSON.stringify({ values, half, t })).toBeLessThanOrEqual(120);
          expect(paths, JSON.stringify({ values, half, t })).toBeLessThanOrEqual(12);
        }
      }
    }
  });

  it('turns the inner solid only while playing and off 0; the orbit leans right end up on an upshift', () => {
    const at = (values: ParamValues, t: number | null) => JSON.stringify(phasorScene(shiftState(values), 1.05, t));
    expect(at(MOON, 3)).not.toBe(at(MOON, 0));
    expect(at({ ...MOON, shift: 0 }, 3)).toBe(at({ ...MOON, shift: 0 }, 0));
    const orbit = (shift: number) => {
      const ring = phasorScene(shiftState({ ...MOON, shift }), 1.05, null)[0].pts as readonly (readonly [number, number])[];
      return ring[0][1] - ring[14][1];
    };
    expect(orbit(50)).toBeGreaterThan(0);
    expect(orbit(-50)).toBeLessThan(0);
    expect(Math.abs(orbit(0))).toBeLessThan(1e-9);
    // ≈ 10° at +50 Hz (the orbit's half-width is 0.5 in the landscape box, was 0.36).
    expect(Math.atan(orbit(50) / (2 * 0.5)) * (180 / Math.PI)).toBeCloseTo(10, 0);
  });

  it('a Spread splits the orbit into two rings with a dot on each; at Dry/wet 0 % the picture is muted', () => {
    const one = phasorScene(shiftState(MOON), 1.05, null);
    const two = phasorScene(shiftState({ ...MOON, spread: 50 }), 1.05, null);
    expect(two.filter((item) => item.close).length).toBe(one.filter((item) => item.close).length + 1);
    const dry = phasorScene(shiftState(DEFAULTS), 1.05, null);
    // Muted: the subject only in the muted ink (the solids' back edges keep their faint accent).
    expect(dry.filter((item) => item.ink === 'fg').length).toBe(0);
  });
});
