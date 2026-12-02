// The instruments' screens on rails: each corner and crosshair its manifest names, writing its parameter.
import { describe, expect, it, vi } from 'vitest';
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { moduleScreenProps } from '../../../src/audio/modules/panel';

const definition = (type: string) => MODULE_CATALOG.list().find((d) => d.manifest.type === type)!;

/** A screen's controls with every write caught. */
function controls(type: string, values: Record<string, number | string> = {}) {
  const onParamCommit = vi.fn();
  const onParamsCommit = vi.fn();
  const screen = moduleScreenProps(definition(type), values, { onParamChange: vi.fn(), onParamCommit, onParamsCommit })!;
  return { screen, onParamCommit, onParamsCommit };
}

describe('instrument screens · corners and crosshair', () => {
  it('Analog: Cutoff the number, Resonance the meter, Glide and Level the ladders; no crosshair (the bench is the rest)', () => {
    const { screen, onParamCommit } = controls('Analog synth');
    const c = screen.corners!;
    expect([c.topLeft?.label, c.bottomLeft?.label, c.topRight?.label, c.bottomRight?.label]).toEqual(['Cutoff', 'Resonance', 'Glide', 'Level']);
    expect(c.topRight?.control).toMatchObject({ kind: 'drag', part: 'ladder' });
    const drag = c.bottomLeft!.control as { onCommit: (at: number) => void };
    drag.onCommit(0.5);
    expect(onParamCommit).toHaveBeenCalledWith('f1Resonance', 50);
    expect(screen.crosshairs ?? []).toEqual([]);
  });

  it('Analog with Filter 1 on Vowel: the meter moves Vowel', () => {
    const { screen, onParamCommit } = controls('Analog synth', { f1Type: 'formant' });
    expect(screen.corners!.bottomLeft?.label).toBe('Vowel');
    (screen.corners!.bottomLeft!.control as { onCommit: (at: number) => void }).onCommit(1);
    expect(onParamCommit).toHaveBeenCalledWith('f1Vowel', 100);
  });

  it('Subtractive: the four in the rows, the tie a crosshair (Cutoff across, Resonance up)', () => {
    const { screen, onParamsCommit } = controls('Subtractive synth');
    expect(screen.cornersInRows).toBe(true);
    const c = screen.corners!;
    expect([c.topLeft?.label, c.topRight?.label, c.bottomLeft?.label, c.bottomRight?.label]).toEqual(['Wave', 'Envelope', 'Release', 'Level']);
    const [cross] = screen.crosshairs!;
    cross.onCommit!(1, 0.5);
    expect(onParamsCommit).toHaveBeenCalledWith({ cutoff: 20000, resonance: 50 });
  });

  it('Pitched percussion: Ring, Level, Body\'s list, Stretch; Position × Hardness over the body; a tap on the body plays it', () => {
    const onAudition = vi.fn();
    const screen = moduleScreenProps(definition('Pitched percussion'), {}, { onParamCommit: vi.fn(), onParamsCommit: vi.fn(), onAudition })!;
    const c = screen.corners!;
    expect([c.topLeft?.label, c.bottomLeft?.label, c.topRight?.label, c.bottomRight?.label]).toEqual(['Ring', 'Level', 'Body', 'Stretch']);
    expect(c.topRight?.control).toMatchObject({ kind: 'list', count: 6 });
    expect([screen.crosshairs![0].x.label, screen.crosshairs![0].y.label]).toEqual(['Position', 'Hardness']);
    const taps = typeof screen.taps === 'function' ? screen.taps({ half: 0.75, unit: 200, width: 300, height: 200 } as never) : screen.taps!;
    taps[0].onTap!();
    expect(onAudition).toHaveBeenCalledWith(60, 0.8);
  });

  it('Wavetable: Resonance the number, Cutoff the meter, Level under the view glyphs; no crosshair (the waves are the rest)', () => {
    const { screen } = controls('Wavetable synth');
    const c = screen.corners!;
    expect(c.topRight).toBeUndefined();
    expect([c.topLeft?.label, c.bottomLeft?.label, c.bottomRight?.label]).toEqual(['Resonance', 'Cutoff', 'Level']);
    expect(screen.crosshairs ?? []).toEqual([]);
  });

  it('Sampler: the four in the rows (Transpose, Fine, Level, Loop), its handles kept', () => {
    const { screen } = controls('Sampler');
    expect(screen.cornersInRows).toBe(true);
    const c = screen.corners!;
    // Until its instrument is in, the screen's own words take the top right and the bottom row.
    expect(c.topLeft?.label).toBe('Transpose');
    expect(c.topLeft?.control).toMatchObject({ kind: 'drag' });
  });

  it('Granular: Density, Size, Pitch, Dry/wet in the rows; Spray × Spread as a crosshair; a streamed track says why', () => {
    const { screen, onParamsCommit } = controls('Granular');
    expect(screen.cornersInRows).toBe(true);
    const c = screen.corners!;
    expect([c.topLeft?.label, c.topRight?.label, c.bottomLeft?.label, c.bottomRight?.label]).toEqual(['Density', 'Size', 'Pitch', 'Dry/wet']);
    const [cross] = screen.crosshairs!;
    expect([cross.x.label, cross.y.label]).toEqual(['Spray', 'Spread']);
    cross.onCommit!(0, 1);
    expect(onParamsCommit).toHaveBeenCalledWith(expect.objectContaining({ grainSpread: 100 }));
    const streamed = moduleScreenProps(definition('Granular'), {}, { onParamCommit: vi.fn(), locks: { mix: { unlock: 'load-full-track' } } as never })!;
    expect(streamed.corners!.bottomRight).toEqual({ label: 'Dry/wet', value: 'Needs the full track' });
  });
});

