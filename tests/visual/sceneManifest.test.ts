// @vitest-environment node
// Scene modules: the visual module manifest format and its validation.
import { describe, it, expect } from 'vitest';

import { MODULE_ERRORS, type ModuleIssue } from '../../src/audio/modules/schema';
import { validateSceneManifest, type SceneModuleManifest } from '../../src/visual/modules/schema';
import { SCENE_GROUPS, SCENE_GROUP_SPECS } from '../../src/visual/sceneGroups';

const codes = (result: { errors: readonly ModuleIssue[] }) => result.errors.map((error) => error.code);

const knob = (key: string, caption: string) => ({
  key, caption, unit: '%', type: 'float' as const, min: 0, max: 100, default: 0, reactivity: 'live' as const,
  mapping: { min: 0, equilibrium: 0, max: 100 },
});

function grainDisk() {
  return {
    id: 'ps.grainDisk',
    version: '1.0.0',
    domain: 'visual' as const,
    kind: 'scene' as const,
    type: 'Grain disk',
    group: 'granular' as const,
    groups: [{ id: 'main', caption: 'Disk', params: [knob('amount', 'Amount'), knob('spread', 'Spread')] }],
  } satisfies SceneModuleManifest;
}

describe('the scene groups', () => {
  it('each declare a tier', () => {
    for (const group of SCENE_GROUPS) expect([0, 1]).toContain(SCENE_GROUP_SPECS[group].tier);
  });
});

describe('a scene module manifest', () => {
  it('accepts a sound one', () => {
    expect(validateSceneManifest(grainDisk())).toEqual({ ok: true, errors: [] });
  });

  it('renders one scene group', () => {
    expect(codes(validateSceneManifest({ ...grainDisk(), group: 'color' }))).toEqual([MODULE_ERRORS.SCENE]);
  });

  it("is a visual scene; the Panel is the look's, with no manifest", () => {
    expect(codes(validateSceneManifest({ ...grainDisk(), domain: 'sound' }))).toEqual([MODULE_ERRORS.DOMAIN]);
    const panel = validateSceneManifest({ ...grainDisk(), kind: 'panel' });
    expect(codes(panel)).toEqual([MODULE_ERRORS.KIND]);
    expect(panel.errors[0].message).toMatch(/the look's/);
  });

  it('carries nothing of a sound module', () => {
    for (const field of ['render', 'dsp', 'scene', 'wetExport']) {
      expect(codes(validateSceneManifest({ ...grainDisk(), [field]: 'x' }))).toEqual([MODULE_ERRORS.SHAPE]);
    }
  });

  it('has Amount and any number of look knobs, every one a mappable live float', () => {
    const withParams = (params: unknown[]) => ({ ...grainDisk(), groups: [{ id: 'main', caption: 'Disk', params }] });
    expect(codes(validateSceneManifest(withParams([knob('spread', 'Spread')])))).toEqual([MODULE_ERRORS.PARAM_KEY]);
    expect(codes(validateSceneManifest(withParams([knob('amount', 'Amount'), knob('a', 'A'), knob('b', 'B'), knob('c', 'C')])))).toEqual([]);
    const structural = validateSceneManifest(withParams([knob('amount', 'Amount'), { ...knob('size', 'Size'), reactivity: 'structural', mapping: undefined }]));
    expect(structural.errors.map((e) => [e.code, e.path])).toEqual([[MODULE_ERRORS.PARAM_TYPE, 'groups[0].params[1]']]);
    expect(codes(validateSceneManifest(withParams([knob('amount', 'Amount'), { ...knob('size', 'Size'), pattern: true, mapping: undefined }])))).toEqual([MODULE_ERRORS.PARAM_TYPE]);
    expect(codes(validateSceneManifest(withParams([{ ...knob('amount', 'Amount'), mapping: undefined }])))).toEqual([MODULE_ERRORS.PARAM_TYPE]);
  });

  it('names the knobs its card exposes among its own, each once', () => {
    expect(codes(validateSceneManifest({ ...grainDisk(), exposes: ['amount'] }))).toEqual([]);
    for (const exposes of [[], ['amount', 'amount'], ['reach'], 'amount']) {
      expect(codes(validateSceneManifest({ ...grainDisk(), exposes }))).toEqual([MODULE_ERRORS.PARAM_KEY]);
    }
  });

  it('reacts to an Input at a designed React, or is linked to its instrument: never both', () => {
    expect(codes(validateSceneManifest({ ...grainDisk(), react: 60 }))).toEqual([]);
    expect(codes(validateSceneManifest({ ...grainDisk(), react: 101 }))).toEqual([MODULE_ERRORS.SHAPE]);
    expect(codes(validateSceneManifest({ ...grainDisk(), link: 'grains' }))).toEqual([]);
    expect(codes(validateSceneManifest({ ...grainDisk(), link: 'notes' }))).toEqual([MODULE_ERRORS.SHAPE]);
    expect(codes(validateSceneManifest({ ...grainDisk(), link: 'grains', react: 60 }))).toEqual([MODULE_ERRORS.SHAPE]);
  });
});
