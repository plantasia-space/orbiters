// @vitest-environment node
// Module manifest v2: the schema, the .dsp binding, the registry and a parameter in words.
import { MODULE_CATALOG } from '../../../src/audio/modules/catalog';
import { describe, it, expect } from 'vitest';

import {
  validateManifest, validateDefinition, listParams, isAudioDevice, isMappable, isNumberParam, slotNotes, isToggleable, enumOptions, mappingDefaults, MODULE_ERRORS,
  type FaustModuleDefinition, type ModuleIssue, type ModuleManifest, type ModuleParam, type NumberParam,
} from '../../../src/audio/modules/schema';
import type { FaustArtifact, FaustDspMeta, FaustUiItem } from '../../../src/audio/modules/engines/faust/faustArtifact';
import { validateDspBinding } from '../../../src/audio/modules/engines/faust/dspBinding';
import { createModuleRegistry, RESOLVE_STATUS } from '../../../src/audio/modules/registry';
import {
  describeParam,
} from '../../../src/audio/modules/capabilities';
import { validateRack, type RackRecord } from '../../../src/rack/index';
import faustTestGainModule, { FAUST_TEST_GAIN_MANIFEST } from '../../../src/audio/modules/audio-effects/faustTestGain/latest';
import bitcrusherModule, { BITCRUSHER_MANIFEST } from '../../../src/audio/modules/audio-effects/bitcrusher/latest';
import { makeRack } from '../../rack/fixtures';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const codes = (result: { errors: readonly ModuleIssue[] }) => result.errors.map((error) => error.code);

/**
 * A manifest as a test edits it into or out of shape. The validators take `unknown`, so a draft
 * may carry any field, or a wrong one.
 */
interface ParamDraft {
  key: string;
  caption: string;
  type: string;
  reactivity?: string;
  default?: number | string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  unit?: string;
  display?: string | null;
  curve?: string;
  control?: string;
  knob?: { origin?: string; originValue?: number; sweep?: number; detent?: number };
}
interface EnumDraft {
  param: string;
  options: Array<{ value: string; icon?: string; text?: string; caption: string }>;
  toggle?: boolean;
}
interface GroupDraft {
  id: string;
  caption: string;
  enum?: EnumDraft;
  enums?: EnumDraft[];
  hero?: string;
  stack?: boolean | string;
  params: ParamDraft[];
}
interface ManifestDraft {
  id: string;
  version: string;
  domain: string;
  kind: string;
  type: string;
  label?: string | null;
  groups: GroupDraft[];
  scene?: string | null;
  wetExport?: boolean;
  dsp: { file: string; controls: Record<string, string> };
}

/** The only fields validateDspBinding reads, laid out so a test can edit them. */
type ArtifactDraft = FaustArtifact & {
  dspMeta: FaustDspMeta & { meta: Array<Record<string, string>>; ui: Array<FaustUiItem & { items: FaustUiItem[] }> };
};

function numberParam(param: ModuleParam): NumberParam {
  if (!isNumberParam(param)) throw new Error(`${param.key} is not a number`);
  return param;
}

/** The design standard's own example (§3), with an int for the bitcrusher-style stepped control. */
function filterManifest() {
  return {
    id: 'ps.filter',
    version: '1.0.0',
    domain: 'sound',
    kind: 'effect',
    type: 'Multimode filter',
    label: 'Veil',
    groups: [
      {
        id: 'tone',
        caption: 'Tone',
        enum: {
          param: 'mode',
          options: [
            { value: 'lowpass', icon: 'lp', caption: 'Low-pass' },
            { value: 'highpass', icon: 'hp', caption: 'High-pass' },
          ],
        },
        params: [
          { key: 'cutoff', caption: 'Cutoff', unit: 'Hz', type: 'float', min: 20, max: 20000, default: 1200, step: 1, precision: 0, curve: 'exp', display: null, reactivity: 'live' },
          { key: 'mode', caption: 'Mode', type: 'enum', default: 'lowpass', reactivity: 'structural' },
          { key: 'poles', caption: 'Poles', type: 'int', min: 1, max: 4, default: 2, step: 1, reactivity: 'live' },
        ],
      },
    ],
    scene: null,
    wetExport: false,
    render: 'faust' as const,
    dsp: { file: 'filter.dsp', controls: { cutoff: 'cutoff', mode: 'mode', poles: 'poles' } },
  } satisfies ModuleManifest;
}

/** The artifact Faust would produce for filterManifest(): the fields the binding reads, nothing more. */
function filterArtifact(): ArtifactDraft {
  const artifact = {
    processorName: 'x',
    dspName: 'filter',
    sampleSize: 4,
    wasmBase64: '',
    dspMeta: {
      inputs: 2,
      outputs: 2,
      meta: [{ name: 'filter' }, { version: '1.0.0' }],
      ui: [{
        type: 'vgroup',
        label: 'filter',
        items: [
          { type: 'hslider', label: 'cutoff', init: 1200, min: 20, max: 20000, step: 1 },
          { type: 'nentry', label: 'mode', init: 0, min: 0, max: 1, step: 1 },
          { type: 'hslider', label: 'poles', init: 2, min: 1, max: 4, step: 1 },
        ],
      }],
    },
  };
  return artifact as unknown as ArtifactDraft;
}

const filterDefinition = (overrides: Partial<FaustModuleDefinition> = {}): FaustModuleDefinition => {
  const manifest = overrides.manifest ?? filterManifest();
  return { id: manifest.id, version: manifest.version, kind: manifest.kind, manifest, dsp: filterArtifact(), ...overrides };
};

describe('the manifest schema', () => {
  it('accepts the design standard example', () => {
    expect(validateManifest(filterManifest())).toEqual({ ok: true, errors: [] });
  });

  it('names the rack it goes in: a visual module validates as a scene module instead', () => {
    const { domain: _drop, ...noDomain } = filterManifest();
    expect(codes(validateManifest(noDomain))).toContain(MODULE_ERRORS.DOMAIN);
    expect(codes(validateManifest({ ...filterManifest(), domain: 'visual' }))).toEqual([MODULE_ERRORS.DOMAIN]);
    expect(MODULE_CATALOG.resolveDomain('ps.bitcrusher', '1.0.0')).toBe('sound');
    expect(MODULE_CATALOG.resolveDomain('ps.nothing', '1.0.0')).toBeUndefined();
  });

  it('refuses the old Star-only kinds: the mixer is part of the Star, not a module', () => {
    for (const kind of ['mixer', 'main', 'macros', 'master']) {
      expect(codes(validateManifest({ ...filterManifest(), kind }))).toContain(MODULE_ERRORS.KIND);
    }
  });

  it('needs a default and a reactivity on every parameter', () => {
    const manifest: ManifestDraft = filterManifest();
    delete manifest.groups[0].params[0].default;
    delete manifest.groups[0].params[2].reactivity;
    expect(codes(validateManifest(manifest))).toEqual(
      expect.arrayContaining([MODULE_ERRORS.PARAM_DEFAULT, MODULE_ERRORS.PARAM_REACTIVITY]),
    );
  });

  it('keeps ints whole, ranges ordered and defaults inside them', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].params[2].step = 0.5;
    manifest.groups[0].params[0].default = 30000;
    expect(codes(validateManifest(manifest))).toEqual(
      expect.arrayContaining([MODULE_ERRORS.PARAM_RANGE, MODULE_ERRORS.PARAM_DEFAULT]),
    );
  });

  it('refuses an exp curve that reaches 0', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].params[0].min = 0;
    expect(codes(validateManifest(manifest))).toContain(MODULE_ERRORS.PARAM_CURVE);
  });

  it('ties an enum parameter to its group enum, and its default to an option', () => {
    const noEnum: ManifestDraft = filterManifest();
    delete noEnum.groups[0].enum;
    expect(codes(validateManifest(noEnum))).toContain(MODULE_ERRORS.ENUM);

    const badDefault: ManifestDraft = filterManifest();
    badDefault.groups[0].params[1].default = 'bandpass';
    expect(codes(validateManifest(badDefault))).toContain(MODULE_ERRORS.PARAM_DEFAULT);
  });

  it('takes several choices as enums, each toggle flipping between exactly two options', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].enums = [{ ...manifest.groups[0].enum!, toggle: true }];
    delete manifest.groups[0].enum;
    manifest.groups[0].enums[0].options[1] = { value: 'highpass', text: 'HP', caption: 'High-pass' };
    expect(validateManifest(manifest)).toEqual({ ok: true, errors: [] });

    const both = clone(manifest);
    both.groups[0].enum = both.groups[0].enums![0];
    expect(codes(validateManifest(both))).toContain(MODULE_ERRORS.ENUM);

    const threeWay = clone(manifest);
    threeWay.groups[0].enums![0].options.push({ value: 'bandpass', icon: 'bp', caption: 'Band-pass' });
    expect(codes(validateManifest(threeWay))).toContain(MODULE_ERRORS.ENUM);

    // An icon and a text together: the glyph, then the number (a slope's curve and "24").
    const twoFaces = clone(manifest);
    twoFaces.groups[0].enums![0].options[1].icon = 'hp';
    expect(validateManifest(twoFaces)).toEqual({ ok: true, errors: [] });

    const faceless = clone(manifest);
    delete faceless.groups[0].enums![0].options[1].text;
    expect(codes(validateManifest(faceless))).toContain(MODULE_ERRORS.ENUM);
  });

  it('takes a mode grid, a monitor control and a when that is a list of conditions', () => {
    const manifest: ManifestDraft = filterManifest();
    (manifest.groups[0] as { modeGrid?: number }).modeGrid = 2;
    const poles = manifest.groups[0].params.find((param) => param.key === 'poles') as { when?: unknown };
    poles.when = [{ mode: ['lowpass'] }, { mode: ['highpass'] }];
    expect(validateManifest(manifest)).toEqual({ ok: true, errors: [] });

    const zeroGrid = clone(manifest);
    (zeroGrid.groups[0] as { modeGrid?: number }).modeGrid = 0;
    expect(codes(validateManifest(zeroGrid))).toContain(MODULE_ERRORS.SHAPE);
    const inlineGrid = clone(manifest);
    (inlineGrid.groups[0] as { inline?: boolean }).inline = true;
    expect(codes(validateManifest(inlineGrid))).toContain(MODULE_ERRORS.SHAPE);

    for (const when of [[], [{}], [{ mode: ['bandpass'] }]]) {
      const bad = clone(manifest);
      (bad.groups[0].params.find((param) => param.key === 'poles') as { when?: unknown }).when = when;
      expect(codes(validateManifest(bad)), JSON.stringify(when)).toContain(MODULE_ERRORS.SHAPE);
    }

    // A monitor is live and suggests no mapping; it is never mappable.
    const monitored = clone(manifest);
    const listen = monitored.groups[0].params.find((param) => param.key === 'poles') as { monitor?: true; mapping?: unknown };
    listen.monitor = true;
    expect(validateManifest(monitored)).toEqual({ ok: true, errors: [] });
    expect(isMappable(listen as ModuleParam)).toBe(false);
    listen.mapping = { min: 1, max: 4 };
    expect(codes(validateManifest(monitored))).toContain(MODULE_ERRORS.PARAM_REACTIVITY);
    const structural = clone(manifest);
    (structural.groups[0].params.find((param) => param.key === 'mode') as { monitor?: true }).monitor = true;
    expect(codes(validateManifest(structural))).toContain(MODULE_ERRORS.PARAM_REACTIVITY);
  });

  it('names a live number parameter of its own group as the hero, and checks knob settings', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].hero = 'cutoff';
    manifest.groups[0].params[0].knob = { origin: 'start', sweep: 300, detent: 0.03 };
    expect(validateManifest(manifest)).toEqual({ ok: true, errors: [] });

    const enumHero = clone(manifest);
    enumHero.groups[0].hero = 'mode';
    expect(codes(validateManifest(enumHero))).toContain(MODULE_ERRORS.SHAPE);

    const badKnob = clone(manifest);
    badKnob.groups[0].params[0].knob = { origin: 'middle', sweep: 400 };
    expect(validateManifest(badKnob).errors.map((e) => e.path)).toEqual([
      'groups[0].params[0].knob.origin', 'groups[0].params[0].knob.sweep',
    ]);

    const enumKnob = clone(manifest);
    enumKnob.groups[0].params[1].knob = { origin: 'center' };
    expect(codes(validateManifest(enumKnob))).toContain(MODULE_ERRORS.PARAM_TYPE);
  });

  it('draws a number parameter with a known control, and stacks a group only on a boolean', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].stack = true;
    manifest.groups[0].params[2].control = 'stepped';
    expect(validateManifest(manifest)).toEqual({ ok: true, errors: [] });

    const bad = clone(manifest);
    bad.groups[0].stack = 'yes';
    bad.groups[0].params[2].control = 'dial';
    expect(validateManifest(bad).errors.map((e) => e.path)).toEqual(['groups[0].params[2].control', 'groups[0].stack']);

    const origin = clone(manifest);
    origin.groups[0].params[0].knob = { origin: 'center', originValue: 1000 };
    expect(validateManifest(origin)).toEqual({ ok: true, errors: [] });
    origin.groups[0].params[0].knob = { originValue: 1000 };
    expect(validateManifest(origin).errors.map((e) => e.path)).toEqual(['groups[0].params[0].knob.originValue']);

    const enumControl = clone(manifest);
    enumControl.groups[0].params[1].control = 'box';
    expect(codes(validateManifest(enumControl))).toContain(MODULE_ERRORS.PARAM_TYPE);
  });

  it('refuses duplicate keys, unbound params and compiled paths in dsp.controls', () => {
    const manifest: ManifestDraft = filterManifest();
    manifest.groups[0].params[2].key = 'cutoff';
    expect(codes(validateManifest(manifest))).toContain(MODULE_ERRORS.PARAM_DUPLICATE);

    const unbound: ManifestDraft = filterManifest();
    delete unbound.dsp.controls.poles;
    unbound.dsp.controls.cutoff = '/filter/s0/cutoff';
    const errors = validateManifest(unbound).errors.filter((error) => error.code === MODULE_ERRORS.DSP);
    expect(errors.map((error) => error.path)).toEqual(['dsp.controls.poles', 'dsp.controls.cutoff']);
  });

  it('derives mappability and the starting mapping from the parameter', () => {
    const [cutoff, mode, poles] = listParams(filterManifest()).map(({ param }) => param);
    expect([cutoff, mode, poles].map(isMappable)).toEqual([true, false, true]);
    expect(mappingDefaults(numberParam(cutoff))).toEqual({ min: 20, equilibrium: 1200, max: 20000, curveLow: 'lin', curveHigh: 'lin' });
  });

  it('starts a mapping from the parameter\'s suggestion, field by field', () => {
    const cutoff = { ...numberParam(listParams(filterManifest())[0].param), mapping: { min: 60, max: 12000, curveHigh: 'exp' as const } };
    expect(mappingDefaults(cutoff)).toEqual({ min: 60, equilibrium: 1200, max: 12000, curveLow: 'lin', curveHigh: 'exp' });
  });

  it('lays the option of the enum it names over the suggestion (a cutoff by filter type)', () => {
    const cutoff = {
      ...numberParam(listParams(filterManifest())[0].param),
      mapping: { min: 150, max: 3000, byOption: { param: 'mode', options: { lp: { min: 400, equilibrium: 20000, max: 80 } } } },
    };
    expect(mappingDefaults(cutoff, (key) => (key === 'mode' ? 'lp' : undefined))).toMatchObject({ min: 400, equilibrium: 20000, max: 80 });
    expect(mappingDefaults(cutoff, () => 'bp')).toMatchObject({ min: 150, equilibrium: 1200, max: 3000 });
    expect(mappingDefaults(cutoff)).toMatchObject({ min: 150, equilibrium: 1200, max: 3000 });
  });

  it('every live parameter of every module suggests its mapping', () => {
    const missing = MODULE_CATALOG.list({ includeDeprecated: true }).flatMap((definition) =>
      listParams(definition.manifest).filter(({ param }) => isMappable(param) && !param.mapping).map(({ param }) => `${definition.manifest.id}.${param.key}`));
    expect(missing).toEqual([]);
  });

  it('every on/off switch of every module is live, so a toggle can flip it', () => {
    const stuck = MODULE_CATALOG.list({ includeDeprecated: true }).flatMap((definition) =>
      listParams(definition.manifest)
        // A panel-only `ui` switch (Chord's Capture) arms the panel, never the sound: no toggle. Nor a
        // monitor (a Utility's Audition): it is for listening while you set it, never played. Nor an
        // optional section's own switch (Axis Notes' Random): a program constant, so it costs nothing while off.
        .filter(({ param }) => param.type === 'enum' && !param.ui && !param.monitor && !param.program && enumOptions(definition.manifest, param.key).length === 2 && !isToggleable(definition.manifest, param))
        .map(({ param }) => `${definition.manifest.id}.${param.key}`));
    expect(stuck).toEqual([]);
  });

  it("refuses a byOption that names no enum of the module, or options it doesn't have", () => {
    const draft: ManifestDraft = filterManifest();
    const cutoff = draft.groups[0].params.find((param) => param.key === 'cutoff') as ParamDraft & { mapping?: object };
    cutoff.mapping = { byOption: { param: 'mood', options: { lp: { max: 80 } } } };
    expect(validateManifest(draft).errors.map((e) => e.path)).toContain('groups[0].params[0].mapping.byOption.param');
    cutoff.mapping = { byOption: { param: 'mode', options: { lp: { max: 80 } } } };
    expect(validateManifest(draft).errors.map((e) => e.path)).toContain('groups[0].params[0].mapping.byOption.options');
  });

  it('refuses a suggested mapping outside the range or with an unknown curve', () => {
    const draft: ManifestDraft = filterManifest();
    const cutoff = draft.groups[0].params.find((param) => param.key === 'cutoff') as ParamDraft & { mapping?: object };
    cutoff.mapping = { min: 5, max: 12000, curveLow: 'steep' };
    const paths = validateManifest(draft).errors.map((error) => `${error.code} ${error.path}`);
    expect(paths.filter((path) => path.includes('.mapping'))).toEqual([
      expect.stringMatching(/^PARAM_RANGE .*\.mapping\.min$/),
      expect.stringMatching(/^PARAM_CURVE .*\.mapping\.curveLow$/),
    ]);
  });
});

describe('the scene a sound module offers', () => {
  it('is one of the scene groups, or none, and always declared', () => {
    expect(validateManifest({ ...filterManifest(), scene: 'brightness' }).ok).toBe(true);
    const { scene: _drop, ...undeclared } = filterManifest();
    expect(codes(validateManifest(undeclared))).toEqual([MODULE_ERRORS.SCENE]);
    expect(codes(validateManifest({ ...filterManifest(), scene: 'color' }))).toEqual([MODULE_ERRORS.SCENE]);
  });

  it('exports the wet level exactly when its group reads a meter', () => {
    expect(validateManifest({ ...filterManifest(), scene: 'space', wetExport: true }).ok).toBe(true);
    expect(codes(validateManifest({ ...filterManifest(), scene: 'space', wetExport: false }))).toEqual([MODULE_ERRORS.SCENE]);
    expect(codes(validateManifest({ ...filterManifest(), scene: 'grit', wetExport: true }))).toEqual([MODULE_ERRORS.SCENE]);
    expect(codes(validateManifest({ ...filterManifest(), scene: null, wetExport: true }))).toEqual([MODULE_ERRORS.SCENE]);
  });

  it('is an audio device\'s only: a MIDI effect has no sound to show', () => {
    expect(codes(validateManifest({ ...filterManifest(), kind: 'midi', scene: 'grit' }))).toContain(MODULE_ERRORS.SCENE);
  });

  it('is declared by audio devices only, across the catalog', () => {
    expect(MODULE_CATALOG.list({ includeDeprecated: true }).every((d) => d.manifest.scene === null || isAudioDevice(d.manifest.kind))).toBe(true);
  });
});

describe('the .dsp binding', () => {
  it('matches the example artifact, enum as an option index', () => {
    expect(validateDspBinding(filterManifest(), filterArtifact())).toEqual([]);
  });

  it('names every mismatch: range, default, version, missing and unbound controls', () => {
    const artifact = filterArtifact();
    const [cutoff, mode] = artifact.dspMeta.ui[0].items;
    cutoff.max = 18000;
    mode.init = 1;
    artifact.dspMeta.meta[1].version = '1.0.1';
    artifact.dspMeta.ui[0].items.push({ type: 'hslider', label: 'drive', init: 0, min: 0, max: 1, step: 0.01 });
    artifact.dspMeta.ui[0].items.splice(2, 1);
    const messages = validateDspBinding(filterManifest(), artifact).map((issue) => issue.message);
    expect(messages).toEqual([
      'the .dsp declares version 1.0.1, the manifest 1.0.0',
      '"cutoff" max is 18000 in the .dsp, max 20000 in the manifest',
      '"mode" init is 1 in the .dsp, default 0 in the manifest',
      'the .dsp has no control labelled "poles"',
      'the .dsp control "drive" is not bound to any parameter',
    ]);
  });
});

describe('faustTestGain, re-described in manifest v2', () => {
  it('is a valid definition whose committed artifact matches it', () => {
    expect(validateDefinition(faustTestGainModule)).toEqual({ ok: true, errors: [] });
    expect(FAUST_TEST_GAIN_MANIFEST.kind).toBe('effect');
  });

  it('carries no Effect Design Standard fields', () => {
    for (const field of ['inputParam', 'dimensionId', 'modules', 'userParamSpec', 'defaults']) {
      expect(FAUST_TEST_GAIN_MANIFEST).not.toHaveProperty(field);
    }
  });
});

describe('bitcrusher', () => {
  it('is a valid definition whose committed artifact matches it', () => {
    expect(validateDefinition(bitcrusherModule)).toEqual({ ok: true, errors: [] });
    expect(BITCRUSHER_MANIFEST.kind).toBe('effect');
  });

  it('has the seven parameters in display order, all live', () => {
    const params = listParams(BITCRUSHER_MANIFEST).map(({ param }) => param);
    expect(params.map((param) => param.key)).toEqual(['mode', 'clipLevel', 'drive', 'resolution', 'downsample', 'mix', 'trim']);
    expect(params.every((param) => param.reactivity === 'live')).toBe(true);
  });

  it('maps every parameter but the enum to an axis', () => {
    const mappable = listParams(BITCRUSHER_MANIFEST).map(({ param }) => param).filter(isMappable).map((param) => param.key);
    expect(mappable).toEqual(['clipLevel', 'drive', 'resolution', 'downsample', 'mix', 'trim']);
  });
});

describe('the definition', () => {
  it('needs migrate on a major after v1, and not on v1', () => {
    const v2 = filterManifest();
    v2.version = '2.0.0';
    const artifact = filterArtifact();
    artifact.dspMeta.meta[1].version = '2.0.0';
    expect(codes(validateDefinition(filterDefinition({ manifest: v2, dsp: artifact })))).toContain(MODULE_ERRORS.MIGRATE);
    expect(codes(validateDefinition(filterDefinition({ migrate: () => ({ params: {}, renames: {} }) })))).toContain(MODULE_ERRORS.MIGRATE);
  });

  it('takes an optional screen, and only as a function', () => {
    expect(validateDefinition(filterDefinition({ screen: () => ({}) })).ok).toBe(true);
    expect(codes(validateDefinition(filterDefinition({ screen: {} } as unknown as Partial<FaustModuleDefinition>)))).toContain(MODULE_ERRORS.SHAPE);
  });

  it('takes formats and sides only as functions of its own parameters', () => {
    const readout = (value: number) => `${value} Hz`;
    expect(validateDefinition(filterDefinition({ formats: { cutoff: readout }, sides: { cutoff: () => 'Low' } })).ok).toBe(true);
    for (const bad of [{ formats: { cutoff: 'hz' } }, { sides: { cutoff: 1 } }, { formats: { nope: readout } }, { sides: null }]) {
      expect(codes(validateDefinition(filterDefinition(bad as unknown as Partial<FaustModuleDefinition>)))).toContain(MODULE_ERRORS.SHAPE);
    }
  });

  it('must agree with its manifest', () => {
    expect(codes(validateDefinition(filterDefinition({ kind: 'instrument' })))).toContain(MODULE_ERRORS.DEFINITION_MISMATCH);
  });
});

/** `groups` with a structural int parameter added to the first (a polyphony unless `overrides` rename it). */
function withPolyphony<G extends { params: unknown[] }>(groups: G[], overrides: Record<string, unknown> = {}): G[] {
  const [first, ...rest] = clone(groups);
  const param = {
    key: 'polyphony', caption: 'Polyphony', type: 'int', reactivity: 'structural', min: 1, max: 16, default: 8, step: 1, ...overrides,
  };
  return [{ ...first, params: [...first.params, param] }, ...rest];
}

/** `groups` with what every notes instrument has besides polyphony, less the keys in `without`. */
function withNotesKit<G extends { params: unknown[] }>(groups: G[], without: string[] = []): G[] {
  const live = (key: string, extra: Record<string, unknown> = {}) => ({
    key, caption: key, type: 'float', reactivity: 'live', min: 0, max: 1000, default: 0, step: 1, ...extra,
  });
  const switches = ['mono', 'legato'];
  const params = [
    ...['attack', 'decay', 'sustain', 'release', 'glide'].map((key) => live(key)),
    live('velocity', { unit: '%', max: 100 }),
    ...switches.map((key) => ({ key, caption: key, type: 'enum', default: 'off', reactivity: 'live' })),
  ].filter((param) => !without.includes(param.key));
  const offOn = [{ value: 'off', text: 'Off', caption: 'Off' }, { value: 'on', text: 'On', caption: 'On' }];
  const kit = {
    id: 'kit', caption: 'Kit', params,
    enums: switches.filter((key) => !without.includes(key)).map((param) => ({ param, options: offOn })),
  };
  return [...clone(groups), kit as unknown as G];
}

describe('the renderer', () => {
  // A host instrument: the filter's surface, rendered by host.ts instead of a .dsp.
  const hostManifest = () => {
    const { dsp: _dsp, ...rest } = filterManifest();
    return { ...rest, kind: 'instrument', plays: 'track', render: 'host' };
  };
  const factory = { requirement: () => 'none', createUnit: async () => { throw new Error('not run here'); } };
  const hostDefinition = (overrides: Record<string, unknown> = {}) => {
    const manifest = hostManifest();
    return { id: manifest.id, version: manifest.version, kind: manifest.kind, manifest, host: factory, ...overrides };
  };

  it('needs a render, faust or host', () => {
    const { render: _render, ...missing } = filterManifest();
    expect(codes(validateManifest(missing))).toContain(MODULE_ERRORS.RENDER);
    expect(codes(validateManifest({ ...filterManifest(), render: 'wasm' }))).toContain(MODULE_ERRORS.RENDER);
  });

  it('keeps host for instruments with no dsp', () => {
    expect(validateManifest(hostManifest()).errors).toEqual([]);
    expect(codes(validateManifest({ ...hostManifest(), kind: 'effect' }))).toContain(MODULE_ERRORS.RENDER);
    expect(codes(validateManifest({ ...hostManifest(), dsp: filterManifest().dsp }))).toContain(MODULE_ERRORS.RENDER);
  });

  it('needs an instrument to say what it plays, notes or track, and nothing else to', () => {
    const { plays: _plays, ...silent } = hostManifest();
    expect(codes(validateManifest(silent))).toContain(MODULE_ERRORS.PLAYS);
    expect(codes(validateManifest({ ...hostManifest(), plays: 'chords' }))).toContain(MODULE_ERRORS.PLAYS);
    expect(validateManifest({ ...hostManifest(), plays: 'notes', groups: withNotesKit(withPolyphony(hostManifest().groups)) }).errors).toEqual([]);
    expect(codes(validateManifest({ ...filterManifest(), plays: 'notes' }))).toContain(MODULE_ERRORS.PLAYS);
  });

  it('refuses a notes instrument without the envelope, Velocity, Mono, Legato or Glide', () => {
    const notes = (without: string[] = [], groups = withPolyphony(hostManifest().groups)) => ({
      ...hostManifest(), plays: 'notes', groups: withNotesKit(groups, without),
    });
    expect(validateManifest(notes()).errors).toEqual([]);
    for (const key of ['attack', 'decay', 'sustain', 'release', 'velocity', 'mono', 'legato', 'glide']) {
      expect(validateManifest(notes([key])).errors.map((e) => [e.code, e.path])).toContainEqual([MODULE_ERRORS.NOTES_KIT, key]);
    }
    // Velocity is 0 … 100 %, Glide starts at 0 (off), and all of them are live.
    const kit = notes();
    const patch = (key: string, change: Record<string, unknown>) => ({
      ...kit, groups: kit.groups.map((group) => ({ ...group, params: group.params.map((p) => ((p as { key: string }).key === key ? { ...(p as object), ...change } : p)) })),
    });
    expect(codes(validateManifest(patch('velocity', { max: 1 })))).toContain(MODULE_ERRORS.NOTES_KIT);
    expect(codes(validateManifest(patch('glide', { min: 1, default: 1 })))).toContain(MODULE_ERRORS.NOTES_KIT);
    expect(codes(validateManifest(patch('attack', { reactivity: 'structural' })))).toContain(MODULE_ERRORS.NOTES_KIT);
    // A track instrument needs none of it.
    expect(codes(validateManifest({ ...hostManifest(), plays: 'track' }))).not.toContain(MODULE_ERRORS.NOTES_KIT);
  });

  it('gives a notes instrument its polyphony, and a note module that adds notes its lanes out', () => {
    const notes = (polyphony: Record<string, unknown> = {}) => ({
      ...hostManifest(), plays: 'notes', groups: withNotesKit(withPolyphony(hostManifest().groups, polyphony)),
    });
    // No polyphony, a live one, or one past sixteen note voices.
    expect(codes(validateManifest({ ...hostManifest(), plays: 'notes' }))).toContain(MODULE_ERRORS.LANES);
    expect(codes(validateManifest(notes({ reactivity: 'live' })))).toContain(MODULE_ERRORS.LANES);
    expect(codes(validateManifest(notes({ max: 32 })))).toContain(MODULE_ERRORS.LANES);

    const chords = (lanesOut: unknown) => ({
      ...filterManifest(),
      kind: 'midi',
      lanesOut,
      groups: withPolyphony(filterManifest().groups, { key: 'size', min: 2, max: 4, default: 3 }),
      dsp: { ...filterManifest().dsp, controls: { ...filterManifest().dsp.controls, size: 'size' } },
    });
    expect(validateManifest(chords(3)).errors).toEqual([]);
    expect(validateManifest(chords({ param: 'size' })).errors).toEqual([]);
    expect(validateManifest(chords({ param: 'size', add: 1 })).errors).toEqual([]);
    expect(codes(validateManifest(chords(0)))).toContain(MODULE_ERRORS.LANES);
    expect(codes(validateManifest(chords({ param: 'cutoff' })))).toContain(MODULE_ERRORS.LANES);
    expect(codes(validateManifest(chords({ param: 'size', add: -2 })))).toContain(MODULE_ERRORS.LANES);
    expect(codes(validateManifest({ ...filterManifest(), lanesOut: 2 }))).toContain(MODULE_ERRORS.LANES);

    expect(slotNotes(notes() as ModuleManifest)).toEqual({ kind: 'instrument', polyphony: 8 });
    expect(slotNotes(notes() as ModuleManifest, { polyphony: 3 })).toEqual({ kind: 'instrument', polyphony: 3 });
    // A stored value is read as played: whole, within range, whatever a preset holds.
    expect(slotNotes(notes() as ModuleManifest, { polyphony: 0 })).toEqual({ kind: 'instrument', polyphony: 1 });
    expect(slotNotes(notes() as ModuleManifest, { polyphony: 2.6 })).toEqual({ kind: 'instrument', polyphony: 3 });
    expect(slotNotes(notes() as ModuleManifest, { polyphony: 99 })).toEqual({ kind: 'instrument', polyphony: 16 });
    expect(slotNotes(hostManifest() as ModuleManifest)).toBeUndefined();
    expect(slotNotes(chords({ param: 'size', add: 1 }) as ModuleManifest, { size: 4 })).toEqual({ kind: 'midi', lanesPerLane: 5 });
    expect(slotNotes(chords({ param: 'size' }) as ModuleManifest, { size: -5 })).toEqual({ kind: 'midi', lanesPerLane: 2 });
    expect(slotNotes({ ...filterManifest(), kind: 'midi' } as ModuleManifest)).toEqual({ kind: 'midi', lanesPerLane: 1 });
    expect(slotNotes(filterManifest() as ModuleManifest)).toBeUndefined();
  });

  it('keeps a pattern parameter live but out of reach of axes and toggles', () => {
    const base = filterManifest();
    const cutoff: ParamDraft & { mapping?: unknown } = base.groups[0].params.find((param) => param.key === 'cutoff')!;
    const { mapping: _mapping, ...rest } = cutoff;
    const withCutoff = (next: object) => ({
      ...base,
      groups: base.groups.map((group, i) => (i === 0 ? { ...group, params: group.params.map((param) => (param.key === 'cutoff' ? next : param)) } : group)),
    });
    const manifest = withCutoff({ ...rest, pattern: true });
    expect(validateManifest(manifest).errors).toEqual([]);
    const pattern = listParams(manifest as ModuleManifest).find(({ param }) => param.key === 'cutoff')!.param;
    expect(isMappable(pattern)).toBe(false);
    // Never structural, and never with a mapping suggestion.
    expect(codes(validateManifest(withCutoff({ ...rest, pattern: true, reactivity: 'structural' })))).toContain(MODULE_ERRORS.PARAM_REACTIVITY);
    expect(codes(validateManifest(withCutoff({ ...rest, pattern: true, mapping: { equilibrium: 1200 } })))).toContain(MODULE_ERRORS.PARAM_REACTIVITY);
  });

  it('takes a host instrument with its factory, and no compiled artifact or readings', () => {
    expect(validateDefinition(hostDefinition()).errors).toEqual([]);
    expect(codes(validateDefinition(hostDefinition({ host: {} })))).toContain(MODULE_ERRORS.RENDER);
    expect(codes(validateDefinition(hostDefinition({ dsp: filterArtifact() })))).toContain(MODULE_ERRORS.RENDER);
    expect(codes(validateDefinition(hostDefinition({ readings: ['level'] })))).toContain(MODULE_ERRORS.RENDER);
  });

  it('refuses a host on a FAUST module', () => {
    expect(codes(validateDefinition({ ...filterDefinition(), host: factory }))).toContain(MODULE_ERRORS.RENDER);
  });
});

describe('the registry', () => {
  const v2Definition = () => {
    const manifest = filterManifest();
    manifest.version = '2.1.0';
    const artifact = filterArtifact();
    artifact.dspMeta.meta[1].version = '2.1.0';
    return filterDefinition({
      manifest,
      dsp: artifact,
      migrate: (params) => {
        const { freq, ...rest } = params;
        return { params: freq === undefined ? rest : { ...rest, cutoff: freq }, renames: { freq: 'cutoff' } };
      },
    });
  };

  it('resolves exact, upgraded, newer, migrated and missing versions', () => {
    const registry = createModuleRegistry([v2Definition()]);
    expect(registry.resolve('ps.filter', '2.1.0').status).toBe(RESOLVE_STATUS.EXACT);
    expect(registry.resolve('ps.filter', '2.0.3').status).toBe(RESOLVE_STATUS.UPGRADED);
    expect(registry.resolve('ps.filter', '2.4.0').status).toBe(RESOLVE_STATUS.NEWER);
    expect(registry.resolve('ps.filter', '1.2.0').status).toBe(RESOLVE_STATUS.MIGRATED);
    expect(registry.resolve('ps.filter', '3.0.0').status).toBe(RESOLVE_STATUS.MISSING);
    expect(registry.resolve('ps.filter', null).status).toBe(RESOLVE_STATUS.MISSING);
    expect(registry.resolve('ps.nope', '1.0.0')).toMatchObject({ status: RESOLVE_STATUS.MISSING, reason: 'unknown module ps.nope' });
  });

  it('migrates stored params and reports the renames axis mappings need', () => {
    const registry = createModuleRegistry([v2Definition()]);
    expect(registry.upgradeSlot({ moduleId: 'ps.filter', moduleVersion: '1.0.0', params: { freq: 800 } })).toMatchObject({
      status: RESOLVE_STATUS.MIGRATED,
      moduleVersion: '2.1.0',
      params: { cutoff: 800 },
      renames: { freq: 'cutoff' },
    });
  });

  it('reports a failing migrate as missing, never half-loaded', () => {
    const definition = { ...v2Definition(), migrate: () => { throw new Error('boom'); } };
    const result = createModuleRegistry([definition]).upgradeSlot({ moduleId: 'ps.filter', moduleVersion: '1.0.0', params: {} });
    expect(result).toMatchObject({ status: RESOLVE_STATUS.MISSING, definition: null });
    expect(result.reason).toContain('boom');
  });

  it('has no path from an older major when the active version carries no migrate', () => {
    const registry = createModuleRegistry([filterDefinition()]);
    expect(registry.resolve('ps.filter', '0.9.0').status).toBe(RESOLVE_STATUS.MISSING);
    expect(registry.resolveKind('ps.filter', '0.9.0')).toBeUndefined();
  });

  it('reports a migrate that returns nothing as missing, not as emptied params', () => {
    const definition = { ...v2Definition(), migrate: () => undefined };
    const result = createModuleRegistry([definition]).upgradeSlot({ moduleId: 'ps.filter', moduleVersion: '1.0.0', params: { freq: 1 } });
    expect(result).toMatchObject({ status: RESOLVE_STATUS.MISSING, params: { freq: 1 } });
  });

  it('refuses an invalid module and a second version of one id', () => {
    const broken = filterDefinition({ manifest: { ...filterManifest(), id: 'ps.broken', groups: [] } });
    broken.id = 'ps.broken';
    const registry = createModuleRegistry([filterDefinition(), filterDefinition(), broken]);
    expect(registry.rejected.map((entry) => entry.id)).toEqual(['ps.filter', 'ps.broken']);
    expect(registry.resolve('ps.broken', '1.0.0').reason).toMatch(/failed validation/);
  });

  it('keeps deprecated modules loadable but out of the picker', () => {
    const registry = createModuleRegistry([filterDefinition({ authoring: { deprecated: true, legacyLabel: 'Legacy' } })]);
    expect(registry.list()).toEqual([]);
    expect(registry.list({ includeDeprecated: true, kind: 'effect' })).toHaveLength(1);
    expect(registry.resolve('ps.filter', '1.0.0').status).toBe(RESOLVE_STATUS.EXACT);
  });

  it('feeds validateRack its kinds', () => {
    const registry = createModuleRegistry([filterDefinition()]);
    expect(registry.resolveKind('ps.filter', '1.0.4')).toBe('effect');
    expect(registry.resolveKind('ps.filter', '2.0.0')).toBeUndefined();
    // makeRack() is a legal v2 record, typed loosely only so the rack tests can break it.
    const { errors } = validateRack(makeRack() as unknown as RackRecord, { resolveKind: registry.resolveKind });
    // Only ps.filter is registered here: every other fixture module is unknown, ps.filter never is.
    const unknown = errors.filter((error) => error.code === 'MODULE_UNKNOWN').map((error) => error.message);
    expect(unknown.length).toBeGreaterThan(0);
    expect(unknown.some((message) => message.includes('ps.filter'))).toBe(false);
  });
});

describe('a parameter in words', () => {
  it('names the module, the range with its unit, the default and what setting it costs', () => {
    const [cutoff, mode] = filterManifest().groups[0].params;
    expect(describeParam(filterManifest(), cutoff)).toMatch(/^Set Cutoff on a Multimode filter \(Veil\) slot: 20–20000 Hz, default 1200\. Live/);
    expect(describeParam(filterManifest(), mode)).toMatch(/one of lowpass, highpass.*Structural/);
  });
});

// Keep the fixtures honest: the helpers above must not mutate what they are given.
it('leaves the manifest it validates untouched', () => {
  const manifest = filterManifest();
  const before = clone(manifest);
  validateManifest(manifest);
  describeParam(manifest, manifest.groups[0].params[0]);
  expect(manifest).toEqual(before);
});
