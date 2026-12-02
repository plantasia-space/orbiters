// Scene module manifest — the typed shape of a visual module and its validation (visual design
// standard, "Scene modules"; MODULE_DESIGN_STANDARD.md, "Where a module lives").
//
// A dimension's visual part holds two kinds: the Panel, whose state is the record's look (no manifest,
// never in a picker), and the scene modules of its visual rack (3D effects, and the World's Ring). Only
// a scene module is stored by id and version, so only it has a manifest. Pure data checks, no three.js,
// no DOM.

import { BODY_KEYS, isOneOf, type BodyKey } from '../../rack/constants';
import {
  MODULE_ERRORS, isMappable, isModuleId, listParams, parseVersion, validateGroup,
  type ModuleGroup, type ModuleIssue, type ModuleManifest, type Report,
} from '../../audio/modules/schema';
import { SCENE_GROUPS, type SceneGroup } from '../sceneGroups';

export const VISUAL_KINDS = Object.freeze(['panel', 'scene'] as const);
export type VisualKind = (typeof VISUAL_KINDS)[number];

/** Every scene module's main knob: how much of its effect shows. */
export const SCENE_AMOUNT_KEY = 'amount';
/** What a linked module draws of its instrument, in place of an Input. */
export const SCENE_LINKS = Object.freeze(['grains'] as const);
export type SceneLink = (typeof SCENE_LINKS)[number];

export interface SceneModuleManifest {
  /** Stable forever; stored in the visual slot as moduleId. */
  id: string;
  /** Semver; stored as moduleVersion. */
  version: string;
  domain: 'visual';
  kind: 'scene';
  /** What it is, always shown ("Grain disk"). */
  type: string;
  label?: string | null;
  /** Its family: what a sound module's suggestion names, and its cost tier. */
  group: SceneGroup;
  /** One line under its knob on the device card: what it shows ("Grains orbit as they play"). */
  hint?: string;
  /**
   * React's designed value (0 … 100 %): how much its Input's level moves what shows when a sound
   * module's suggestion adds it. Absent = 0. A linked module has none.
   */
  react?: number;
  /**
   * A linked module: it draws one instrument's own events (`grains`), which no bus analysis carries, so
   * its slot holds a link to that instrument in place of an Input. The exception, never the default.
   */
  link?: SceneLink;
  /** The bodies whose dimensions may hold it. Absent = any (the Ring is the World's alone). */
  bodies?: readonly BodyKey[];
  /**
   * It has a colour of its own beside its knobs (the Ring): stored in its slot's params as `color`, a
   * hex string, absent while it follows the look's. No axis maps it.
   */
  color?: true;
  /** The knobs its card shows, by key, in order. Absent = all of them. The rest stay mappable in its full view. */
  exposes?: readonly string[];
  /** Amount and its look knobs, every one a live float an axis can map. */
  groups: readonly ModuleGroup[];
}

/** What only a sound module carries: a scene module has none of it. */
const SOUND_ONLY = ['render', 'dsp', 'plays', 'scene', 'wetExport', 'assets', 'lanesOut', 'latch', 'player', 'category'] as const;

/** Checks any value; a manifest that passes is a sound SceneModuleManifest. */
export function validateSceneManifest(input: unknown): { ok: boolean; errors: ModuleIssue[] } {
  const errors: ModuleIssue[] = [];
  const report: Report = (code, path, message) => errors.push({ code, path, message });
  if (!input || typeof input !== 'object') {
    report(MODULE_ERRORS.SHAPE, '', 'a manifest is an object');
    return { ok: false, errors };
  }
  const manifest = input as Record<string, unknown>;
  if (!isModuleId(manifest.id)) report(MODULE_ERRORS.ID, 'id', 'id is a dotted lowercase name, e.g. ps.grainDisk');
  if (!parseVersion(manifest.version)) report(MODULE_ERRORS.VERSION, 'version', 'version is semver x.y.z');
  if (manifest.domain !== 'visual') report(MODULE_ERRORS.DOMAIN, 'domain', "a scene module's domain is 'visual'");
  if (manifest.kind !== 'scene') {
    report(MODULE_ERRORS.KIND, 'kind', isOneOf(VISUAL_KINDS, manifest.kind)
      ? `the ${manifest.kind} is the look's: it has no manifest`
      : "a visual module's kind is 'scene'");
  }
  if (typeof manifest.type !== 'string' || !manifest.type) report(MODULE_ERRORS.SHAPE, 'type', 'type (what it is) is required');
  if (manifest.label !== undefined && manifest.label !== null && typeof manifest.label !== 'string') {
    report(MODULE_ERRORS.SHAPE, 'label', 'label is a string or null');
  }
  if (!isOneOf(SCENE_GROUPS, manifest.group)) report(MODULE_ERRORS.SCENE, 'group', `group is one of ${SCENE_GROUPS.join(' | ')}`);
  for (const key of SOUND_ONLY) {
    if (manifest[key] !== undefined) report(MODULE_ERRORS.SHAPE, key, `${key} is a sound module's; a scene module has none`);
  }

  const seen = { keys: new Set<string>(), groupIds: new Set<string>() };
  if (!Array.isArray(manifest.groups) || manifest.groups.length === 0) {
    report(MODULE_ERRORS.SHAPE, 'groups', 'a module has at least one group');
    return { ok: false, errors };
  }
  manifest.groups.forEach((group: unknown, i: number) => validateGroup(group, `groups[${i}]`, seen, report));
  if (errors.length > 0) return { ok: false, errors };

  // Its knobs are mapped like sound knobs: each one a live float with its mapping, Amount among them.
  const groups = manifest.groups as ModuleGroup[];
  groups.forEach((group, i) => group.params.forEach((param, j) => {
    if (param.type !== 'float' || !isMappable(param) || !param.mapping) {
      report(MODULE_ERRORS.PARAM_TYPE, `groups[${i}].params[${j}]`, 'every scene knob is a live float an axis can map, with its mapping');
    } else if (param.mapping.equilibrium !== param.default) {
      // Its default is the designed look, and an axis at rest shows it.
      report(MODULE_ERRORS.PARAM_TYPE, `groups[${i}].params[${j}].mapping`, "a scene knob's mapping rests on its default (equilibrium = default)");
    }
  }));
  const params = listParams(manifest as unknown as ModuleManifest).map(({ param }) => param);
  if (!params.some((param) => param.key === SCENE_AMOUNT_KEY)) {
    report(MODULE_ERRORS.PARAM_KEY, 'groups', `a scene module has ${SCENE_AMOUNT_KEY}: how much of its effect shows`);
  }
  if (manifest.react !== undefined && (typeof manifest.react !== 'number' || !(manifest.react >= 0 && manifest.react <= 100))) {
    report(MODULE_ERRORS.SHAPE, 'react', 'react is its designed value, 0 … 100');
  }
  if (manifest.link !== undefined && !isOneOf(SCENE_LINKS, manifest.link)) {
    report(MODULE_ERRORS.SHAPE, 'link', `link is one of ${SCENE_LINKS.join(' | ')}`);
  }
  if (manifest.link !== undefined && manifest.react !== undefined) {
    report(MODULE_ERRORS.SHAPE, 'react', 'a linked module has no Input, so no react');
  }
  if (manifest.bodies !== undefined && !(Array.isArray(manifest.bodies) && manifest.bodies.length > 0 && manifest.bodies.every((body) => isOneOf(BODY_KEYS, body)))) {
    report(MODULE_ERRORS.SHAPE, 'bodies', `bodies lists some of ${BODY_KEYS.join(' | ')}`);
  }
  if (manifest.color !== undefined && manifest.color !== true) report(MODULE_ERRORS.SHAPE, 'color', 'color is true or absent');
  if (manifest.exposes !== undefined) {
    const keys = new Set(params.map((param) => param.key));
    const exposes = Array.isArray(manifest.exposes) ? manifest.exposes : null;
    if (!exposes || exposes.length === 0 || new Set(exposes).size !== exposes.length || !exposes.every((key) => keys.has(key))) {
      report(MODULE_ERRORS.PARAM_KEY, 'exposes', 'exposes lists knobs of its own, each once');
    }
  }
  return { ok: errors.length === 0, errors };
}
