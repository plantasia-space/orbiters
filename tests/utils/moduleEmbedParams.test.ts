/**
 * The module embed's URL: one module, its opening values and first sound, and nothing else read.
 */
import { describe, it, expect } from 'vitest';
import { getModuleEmbedFromUrl } from '../../src/utils/urlParams';

const parse = (query: string) => getModuleEmbedFromUrl(new URLSearchParams(query));

describe('getModuleEmbedFromUrl', () => {
  it('is null unless the URL asks for a module embed', () => {
    expect(parse('module=oneReverb')).toBeNull();
    expect(parse('embed=orbiter&module=oneReverb')).toBeNull();
    expect(parse('mode=edit&demo=1')).toBeNull();
  });

  it('takes a module by its id or by its last part', () => {
    expect(parse('embed=module&module=ps.oneReverb')?.moduleId).toBe('ps.oneReverb');
    expect(parse('embed=MODULE&module=oneReverb')?.moduleId).toBe('ps.oneReverb');
  });

  it('refuses a module name that is not a plain id', () => {
    expect(parse('embed=module')).toBeNull();
    expect(parse('embed=module&module=../x')).toBeNull();
    expect(parse('embed=module&module=ps.')).toBeNull();
    expect(parse('embed=module&module=a b')).toBeNull();
  });

  it('reads the opening values as text, skipping pairs without a key or a value', () => {
    expect(parse('embed=module&module=delay&set=mix:100,pingPong:on,time,:4,feedback:')?.set)
      .toEqual({ mix: '100', pingPong: 'on' });
    expect(parse('embed=module&module=delay')?.set).toEqual({});
  });

  it('reads keys as the manifest writes them, underscores too (a grid\'s cells), and nothing else', () => {
    expect(parse('embed=module&module=wavetable&set=m_lfo1_pos1:60,pos1:10')?.set).toEqual({ m_lfo1_pos1: '60', pos1: '10' });
    expect(parse('embed=module&module=wavetable&set=a-b:1,a.b:2')?.set).toEqual({});
  });

  it('reads the first sound only as a plain word', () => {
    expect(parse('embed=module&module=delay&source=drums')?.source).toBe('drums');
    expect(parse('embed=module&module=delay&source=Drums!')?.source).toBeNull();
    expect(parse('embed=module&module=delay')?.source).toBeNull();
  });

  it('ignores an Orbiter, a track or a world on the same URL', () => {
    const embed = parse('embed=module&module=delay&orbiterId=abc&trackId=t&worldId=w&mode=edit');
    expect(embed).toEqual({ moduleId: 'ps.delay', set: {}, source: null });
  });
});
