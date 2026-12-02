/**
 * @file src/ui/react/studio/assistant/assistantCapabilities.ts
 * @description What an assistant needs in the Studio besides the edits the UI already makes: finding
 * what exists (`modules.list`, `modules.describe`, `presets.list`), reading the Orbiter back
 * (`rack.summary`, `rack.validate`) and presets (`preset.apply`, `preset.save`). How things work (the
 * help pages) comes with Orchidea's platform set (`studioPlatform.ts`). Registered in the
 * Studio's one registry like every other capability, so any caller (the UI, the assistant, MCP) gets the
 * same checks and the same undo.
 *
 * And which Studio capabilities an assistant is given: every one but those that affect other people
 * (risk `others`: releasing, access, sharing) and `NOT_FOR_ASSISTANT`, so an action the Studio gains
 * reaches the assistant with it. Module parameters are reached through `modules.describe` and
 * `rack.setModuleParam`, never one tool per parameter.
 */
import type { CapabilityDescriptor, InvokeMeta, JsonSchema } from 'plantasia.space-orchidea/capabilities';
import { UnknownCapabilityError } from 'plantasia.space-orchidea/capabilities';
import type { AssistantRegistry } from 'plantasia.space-orchidea/assistant';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { slotWeight } from '../../../../audio/modules/moduleLoad';
import { SCENE_CATALOG } from '../../../../visual/scene/catalog';
import { describeParam } from '../../../../audio/modules/capabilities';
import { paramFormat } from '../../../../audio/modules/panel';
import { isScaleId, normalizeTonality } from '../../../../sync/tonality';
import { enumOptions, findParam, listParams, notOfferedWords, type ModuleGroup, type ModuleManifest, type ModuleParam } from '../../../../audio/modules/schema';
import { listOrbiterPresets, createOrbiterPreset } from '../../../../api/orbiterPresetService';
import type { PlantasiaPreset } from '../../../../presets';
import { officialPreset, officialPresets } from '../../../../presets/presetLibrary';
import { DEMO_WRITE_CODE, isDemoReadOnly } from '../../../../offline/offlineMode';
import { releasedBodies } from '../../../../rack/bodies';
import { BODY_KEYS } from '../../../../rack/constants';
import type { RackRecord } from '../../../../rack';
import { currentPreset, loadedRack, targetModuleId, type PresetTarget } from '../rack/presetTargets';
import { AXES, BODIES, DIMENSIONS, bodyOf, listUnmappedKnobs, rackOf, visualRackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import { rackReleaseIssues } from '../stage/stageCapabilities';
import { PITCH_CLASS_LIST } from '../../../../audio/notes/noteNames';
import type { DeckReadout } from '../../engine/engineTypes';
import { ASSISTANT_LABELS } from './assistantLabels';
import { soundCheck } from './soundCheck';

/**
 * Studio capabilities an assistant never gets besides those that affect other people:
 * - `rack.replace`, a whole rack at once: how presets load, which `preset.apply` does with a preset's checks.
 * - `studio.getState`: the whole document, sharing roster included; `rack.summary` says what an assistant needs.
 * - The cover and the preview track and World: an assistant has no way to find a real one, so it could only
 *   make one up, and what it set would show to everyone once the Orbiter is released.
 */
export const NOT_FOR_ASSISTANT: readonly string[] = Object.freeze([
  'rack.replace',
  'studio.getState',
  'orbiter.setCover',
  'orbiter.setPreviewTrack',
  'orbiter.setPreviewWorld',
]);

/** The backend's own estimate of a tool list's tokens (characters / 3, plus 10 %), so both sides count alike. */
export function toolTokens(tools: ReadonlyArray<{ name: string; description: string; inputSchema: unknown }>): number {
  const json = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
  return Math.ceil((json.length / 3) * 1.1);
}

/**
 * The Studio's registry as an assistant sees it: everything but risk `others` and `NOT_FOR_ASSISTANT`,
 * listed and callable, each with the words a person reads for it in "What was changed".
 */
export function studioAssistantRegistry(registry: AssistantRegistry): AssistantRegistry {
  const never = new Set(NOT_FOR_ASSISTANT);
  const listed = () => new Set(registry.list().filter((info) => info.risk !== 'others' && !never.has(info.name)).map((info) => info.name));
  return {
    list: (opts) => registry.list(opts)
      .filter((info) => info.risk !== 'others' && !never.has(info.name))
      .map((info) => ({ ...info, label: ASSISTANT_LABELS[info.name] ?? null })),
    isAvailable: (name) => listed().has(name) && registry.isAvailable(name),
    invoke: async (name, args, opts) => {
      if (!listed().has(name)) throw new UnknownCapabilityError(name);
      return registry.invoke(name, args, opts);
    },
  };
}

/** What of the Orbiter's key and tempo the audio playing leads now (the deck's answer). */
export type PlayLead = Pick<DeckReadout, 'audioTonality' | 'audioTempo'>;

interface AssistantHost {
  getRack: () => Rack;
  /** What the audio playing leads; null before the Studio's voice is there. */
  lead?: () => PlayLead | null;
  /** The Studio registry's own invoke: a preset loads through `rack.replace`, one undo step. */
  invoke: (name: string, args: Record<string, unknown>, meta: InvokeMeta) => Promise<unknown>;
  /** What stops a release now (`releaseBlockers`). */
  blockers: () => readonly string[];
  /** Whether the transport runs; null before the Studio's voice is there. */
  playing?: () => boolean | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Descriptor = CapabilityDescriptor<Record<string, unknown>, any>;

const MODULE_KINDS = ['instrument', 'effect', 'generator', 'midi', 'visual'] as const;
const PRESET_KINDS = ['module', 'body', 'rack'] as const;
/** What a page of a result may hold: the assistant cuts a result at about 1600 characters. */
const PAGE_CHARS = 1200;
/** The preset library's own limit on a name. */
const PRESET_NAME_MAX = 80;

const KIND_ARG: JsonSchema = { type: 'string', enum: [...PRESET_KINDS] };
/** Which preset place: `kind`, plus body (body, module) and dimension + slotId (module). */
const TARGET_PROPERTIES: Record<string, JsonSchema> = {
  kind: KIND_ARG,
  body: { type: 'string', enum: [...BODIES] },
  dimension: { type: 'string', enum: [...DIMENSIONS] },
  slotId: { type: 'string', minLength: 1 },
};

interface TargetArgs {
  kind: PresetTarget['kind'];
  body?: BodyKey;
  dimension?: DimensionId;
  slotId?: string;
}

/** A body preset only loads into its own body (the Moon's into the Moon); any other kind fits. */
const fitsBody = (document: PlantasiaPreset | null, kind: PresetTarget['kind'], body: BodyKey | undefined): boolean =>
  !!document && (kind !== 'body' || (document.kind === 'body' && document.body.kind === body));

const targetOf = ({ kind, body, dimension, slotId }: TargetArgs): PresetTarget | null => {
  if (kind === 'rack') return { kind };
  if (!body) return null;
  if (kind === 'body') return { kind, body };
  return dimension && slotId ? { kind, body, dimension, slotId } : null;
};

/** Why a preset place can't be used now, or null. */
const targetProblem = (rack: Rack, args: TargetArgs): string | null => {
  const target = targetOf(args);
  if (!target) return 'incompleteTarget';
  if (target.kind === 'body' && !bodyOf(rack, target.body)) return 'noBody';
  if (target.kind === 'module' && !targetModuleId(rack as RackRecord, target)) return 'noSlot';
  return null;
};

/** As many of `lines` from `offset` as fit a page (at least one), and where the next page starts (null: none). */
function page(lines: readonly string[], offset: number): { lines: string[]; next: number | null } {
  const out: string[] = [];
  let used = 0;
  let i = offset;
  for (; i < lines.length; i += 1) {
    if (out.length && used + lines[i].length > PAGE_CHARS) break;
    out.push(lines[i]);
    used += lines[i].length + 3;
  }
  return { lines: out, next: i < lines.length ? i : null };
}

const OFFSET_ARG: JsonSchema = { type: 'integer', minimum: 0 };

/** A module's name as the picker shows it. */
const nameOf = (manifest: ModuleManifest) => (manifest.label ? `${manifest.type} (${manifest.label})` : manifest.type);

/** A sound or visual module's manifest: a visual one reads as a sound one does (groups of parameters). */
const manifestOf = (moduleId: string): ModuleManifest | undefined =>
  MODULE_CATALOG.get(moduleId)?.manifest ?? (SCENE_CATALOG.get(moduleId)?.manifest as unknown as ModuleManifest | undefined);

/** The module in a slot (sound or visual), by its slot id: what `modules.describe` takes besides a module id. */
function moduleInSlot(rack: Rack, slotId: string): string | null {
  for (const body of BODIES) {
    for (const dimension of bodyOf(rack, body)?.dimensions ?? []) {
      const slot = [...rackOf(rack, body, dimension.id), ...visualRackOf(rack, body, dimension.id)].find((s) => s.slotId === slotId);
      if (slot) return slot.moduleId;
    }
  }
  return null;
}

/** The module `modules.describe` is asked about: a module id as it is, or the module in a slot; null for one no catalog has. */
const describedModule = (rack: Rack, moduleId: string): string | null => {
  const id = manifestOf(moduleId) ? moduleId : moduleInSlot(rack, moduleId);
  return id && manifestOf(id) ? id : null;
};

/** A module's name as the picker shows it, by id (sound or visual); the id itself for one no catalog has. */
export const moduleName = (moduleId: string): string => {
  const manifest = manifestOf(moduleId);
  return manifest ? nameOf(manifest) : moduleId;
};

/** A sound module's load at its defaults, as `rack.load` weighs a slot. */
const loadOf = (moduleId: string) => Math.round(slotWeight({ moduleId }) * 10) / 10;

/** A visual module in `modules.list`: what limits where it goes. */
function visualLine(moduleId: string): string {
  const { manifest } = SCENE_CATALOG.get(moduleId)!;
  const where = manifest.link ? ' (comes with its instrument, not added alone)' : manifest.bodies ? ` (${manifest.bodies.join(', ')} only)` : '';
  return `${manifest.id} ${manifest.type}${where}`;
}


/** The longest run of steps a parameter is listed by name in (a rate's note values). */
const MAX_NAMED_STEPS = 48;
/** A step that reads as a plain count or amount ('2 ×', '50 %', '∞'): its number says it already. */
const PLAIN_STEP = /^[\d.,\s×x%+\-−∞]*$/;

/**
 * A stepped parameter the module reads its own way (a rate: 5 reads '1/16'), as each step's name:
 * '0=1/32, 1=1/16T, …'. What its panel shows, so the assistant sets the step a person names and never
 * works a note value out from the number. Null for any other parameter.
 */
export function stepNames(moduleId: string, param: ModuleParam): string | null {
  const definition = MODULE_CATALOG.get(moduleId);
  if (param.type !== 'int' || !definition?.formats?.[param.key] || param.max - param.min > MAX_NAMED_STEPS) return null;
  const read = paramFormat(definition, param);
  const names: string[] = [];
  for (let value = param.min; value <= param.max; value += 1) names.push(read(value));
  // A table of names (a rate's note values, a chord set's names); a count ('2 ×') reads as its number.
  if (names.every((name) => PLAIN_STEP.test(name))) return null;
  return names.map((name, i) => `${param.min + i}=${name}`).join(', ');
}

/** One parameter in one short line: key, caption (with its group's), range or options, default, and when it is not a plain live value. */
function paramLine(moduleId: string, manifest: ModuleManifest, group: ModuleGroup, param: ModuleParam): string {
  const named = stepNames(moduleId, param);
  const range = param.type === 'enum'
    ? enumOptions(manifest, param.key).map((option) => option.value).join('|')
    : param.type === 'text'
      ? `text ≤ ${param.maxLength}`
      : named
        ? `steps ${named}`
        : `${param.min}–${param.max}${param.unit ? ` ${param.unit}` : ''}${param.type === 'int' ? ' int' : ''}`;
  const notes = [param.reactivity !== 'live' ? 'structural' : '', param.pattern ? 'pattern' : ''].filter(Boolean).join(', ');
  const caption = param.caption.startsWith(group.caption) ? param.caption : `${group.caption} ${param.caption}`;
  return `${param.key}: ${caption}, ${range}, default ${param.default}${notes ? ` (${notes})` : ''}`;
}

/** A parameter's caption, for a slot's module (a fixed target, `mixer` or `world.I`, is named as it is). */
function captionOf(rack: Rack, body: BodyKey, dimension: DimensionId, module: string, parameter: string): string {
  const slot = rackOf(rack, body, dimension).find((s) => s.slotId === module) ?? visualRackOf(rack, body, dimension).find((s) => s.slotId === module);
  const caption = slot ? findParam(manifestOf(slot.moduleId), parameter)?.caption : null;
  return caption ? `${caption} [${module}.${parameter}]` : `${module}.${parameter}`;
}

/** A key in words: "D minorPentatonic", "C (no scale)". */
const keyWords = ({ root, scale }: { root: number; scale: string | null }) => {
  const words = scale == null ? '(no scale)' : isScaleId(scale) ? scale : `${scale} (a scale this build doesn't know; it plays no scale here)`;
  return `${PITCH_CLASS_LIST[normalizeTonality({ root, scale: null }).root]} ${words}`;
};

/** What the Orbiter plays in, and what of it the audio leads now. */
function playSummary(rack: Rack, lead: PlayLead | null): string {
  const { tonality, tempo, launchGrid } = rack.play ?? {};
  const own = `Plays in (the Orbiter's own): key ${tonality ? keyWords(tonality) : 'not set (C)'}, tempo ${tempo != null ? `${tempo} BPM` : 'not set'}, launch grid ${launchGrid ?? 'not set (1bar)'}.`;
  const led = [
    lead?.audioTempo != null ? `its tempo (${lead.audioTempo} BPM)` : null,
    lead?.audioTonality ? `its key (${keyWords(lead.audioTonality.tonality)}, from its ${lead.audioTonality.source === 'analysis' ? 'analysis' : `${lead.audioTonality.source}'s track settings`})` : null,
  ].filter(Boolean);
  return led.length ? `${own} When it opens with this audio, the audio's own ${led.join(' and ')} come first; the Orbiter's play where an audio has none.` : own;
}

/** The Orbiter in plain words, a line each: what it plays in, each body, its wiring, each dimension's modules, and what each axis drives. */
export function rackSummary(rack: Rack, lead: PlayLead | null = null): string[] {
  const lines: string[] = [playSummary(rack, lead)];
  for (const body of BODIES) {
    const current = bodyOf(rack, body);
    if (!current) {
      lines.push(`${body}: not in this Orbiter.`);
      continue;
    }
    const wiring = current.routing.stages.map((stage) => stage.join(' + ')).join(' → ');
    lines.push(`${body}: wiring ${wiring || '—'}.`);
    for (const dimension of current.dimensions) {
      if (!dimension.enabled) {
        lines.push(`  ${dimension.id}: off.`);
        continue;
      }
      const modules = rackOf(rack, body, dimension.id)
        .map((slot) => `${slot.slotId} ${MODULE_CATALOG.get(slot.moduleId) ? nameOf(MODULE_CATALOG.get(slot.moduleId)!.manifest) : slot.moduleId}`)
        .join(', ');
      const axes = AXES.map((axis) => {
        const { name, mappings } = dimension.axes[axis];
        const driven = mappings.map((m) => captionOf(rack, body, dimension.id, m.module, m.parameter)).join(', ');
        return `${axis}${name ? ` "${name}"` : ''} → ${driven || 'nothing'}`;
      }).join('; ');
      const visuals = visualRackOf(rack, body, dimension.id)
        .map((slot) => `${slot.slotId} ${SCENE_CATALOG.get(slot.moduleId)?.manifest.type ?? slot.moduleId}${slot.on ? '' : ' (off)'}`)
        .join(', ');
      lines.push(`  ${dimension.id}: ${modules || 'no modules'}. Visuals: ${visuals || 'none'}. ${axes}.`);
    }
  }
  return lines;
}

export function createAssistantCapabilities({ getRack, invoke, blockers, lead = () => null, playing = () => null }: AssistantHost): Descriptor[] {
  return [
    {
      name: 'modules.list',
      kind: 'query',
      description: 'The modules of one kind: what a sound rack holds (instrument, effect, generator, midi) or a visual rack (visual, added with visual.add): id, name and, for a sound module, its load at its defaults on rack.load\'s scale (an instrument at its default Voices; fewer Voices weigh less): compare them to pick a lighter one. "one knob" modules have a single Amount.',
      inputSchema: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: [...MODULE_KINDS] } } },
      execute: ({ kind }: { kind: (typeof MODULE_KINDS)[number] }) => (kind === 'visual'
        ? SCENE_CATALOG.list().map(({ manifest }) => visualLine(manifest.id))
        : MODULE_CATALOG.list({ kind }).map(({ manifest }) => `${manifest.id} ${nameOf(manifest)}${listParams(manifest).length === 1 ? ' (one knob)' : ''}${manifest.bodies ? ` (${manifest.bodies.join(', ')} only)` : ''} load ${loadOf(manifest.id)}`)
      ).join('; '),
    },
    {
      name: 'modules.describe',
      kind: 'query',
      description: "A module's parameters, one line each (key: caption, range or options, default), a page at a time from `offset`; `next` is the next page's offset. `moduleId`: a module id (sound or visual) or a slot id, for the module in that slot. With `key`, that parameter in full. Set a sound module's with rack.setModuleParam, a visual module's with visual.set.",
      inputSchema: {
        type: 'object',
        required: ['moduleId'],
        properties: { moduleId: { type: 'string', minLength: 1 }, key: { type: 'string', minLength: 1 }, offset: OFFSET_ARG },
      },
      precheck: ({ moduleId, key }: { moduleId: string; key?: string }) => {
        const id = describedModule(getRack(), moduleId);
        if (!id) return { ok: false, reason: 'unknownModule' };
        if (!key) return { ok: true };
        const param = findParam(manifestOf(id), key);
        if (!param) return { ok: false, reason: 'unknownParameter' };
        // Set on the running voice from its panel, never stored: not a value to set.
        return param.monitor ? { ok: false, reason: 'monitorControl' } : { ok: true };
      },
      execute: ({ moduleId, key, offset = 0 }: { moduleId: string; key?: string; offset?: number }) => {
        const id = describedModule(getRack(), moduleId)!;
        const manifest = manifestOf(id)!;
        if (key) {
          const param = findParam(manifest, key)!;
          const named = stepNames(id, param);
          return named ? `${describeParam(manifest, param)} Its steps by name: ${named}.` : describeParam(manifest, param);
        }
        const visual = !!SCENE_CATALOG.get(id);
        // A monitor control is set on the running voice from its panel, never stored: not a value to set.
        const lines = listParams(manifest)
          .filter(({ param }) => !param.monitor).map(({ group, param }) => paramLine(id, manifest, group, param));
        const { lines: params, next } = page(lines, offset);
        // Bodies it isn't offered on, and why: one a stored rack has there anyway runs bypassed.
        const notOn = BODY_KEYS.map((body) => notOfferedWords(manifest, body)).filter(Boolean);
        const where = notOn.length ? `. ${notOn.join(' ')} One a rack has there anyway runs bypassed.` : '';
        return { module: `${manifest.id} ${nameOf(manifest)}, ${visual ? 'visual' : manifest.kind}${where}`, count: lines.length, params, next };
      },
    },
    {
      name: 'presets.list',
      kind: 'query',
      description: "Presets that load into a module (`moduleId`), a body (`body`) or the whole rack: the user's own (`mine id: name`) first, then the published libraries' (`library/id: name`), a page at a time from `offset`. Load one with preset.apply.",
      inputSchema: {
        type: 'object',
        required: ['kind'],
        properties: { kind: KIND_ARG, moduleId: { type: 'string', minLength: 1 }, body: TARGET_PROPERTIES.body, offset: OFFSET_ARG },
      },
      precheck: ({ kind, moduleId, body }: { kind: string; moduleId?: string; body?: BodyKey }) => {
        if (kind === 'module' && !moduleId) return { ok: false, reason: 'needsModuleId' };
        if (kind === 'body' && !body) return { ok: false, reason: 'needsBody' };
        return { ok: true };
      },
      execute: async ({ kind, moduleId, body, offset = 0 }: { kind: PresetTarget['kind']; moduleId?: string; body?: BodyKey; offset?: number }) => {
        const filter = { kind, moduleId: kind === 'module' ? moduleId : undefined };
        const [groups, mine] = await Promise.all([
          // Either list may be unreachable: the other still answers.
          officialPresets({ ...filter, bodyKind: kind === 'body' ? body : undefined }).catch(() => []),
          isDemoReadOnly() ? Promise.resolve([]) : listOrbiterPresets(filter).catch(() => null),
        ]);
        const lines = [
          ...(mine === null ? ["mine: the user's own presets can't be read right now"] : mine.filter((entry) => fitsBody(entry.document, kind, body)).map((entry) => `mine ${entry.id}: ${entry.name}`)),
          ...groups.flatMap((group) => group.presets.map((preset) => `${group.library.id}/${preset.id}: ${preset.name}`)),
        ];
        const { lines: presets, next } = page(lines, offset);
        return { presets, next };
      },
    },
    {
      name: 'rack.summary',
      kind: 'query',
      description: "The Orbiter in plain words: what it plays in (its key, tempo and launch grid, and which of them the audio playing comes with), each body (world, moon, star) and its wiring, each dimension's sound and visual modules with their slot ids, and what each axis (x, y, z) drives; a page at a time from `offset`.",
      inputSchema: { type: 'object', properties: { offset: OFFSET_ARG } },
      execute: ({ offset = 0 }: { offset?: number }) => {
        const { lines, next } = page(rackSummary(getRack(), lead()), offset);
        return next === null ? lines.join('\n') : { summary: lines.join('\n'), next };
      },
    },
    {
      name: 'rack.validate',
      kind: 'query',
      description: 'What stops the Orbiter being released now (name, cover, firstInstrument, rack, unmapped, permission…), the rack rules it breaks, the knobs (body, dimension, axis) that drive nothing, and whether it can be heard now (`sound`: an instrument with notes to play, not muted, the transport running), with what keeps it silent and the fix.',
      inputSchema: { type: 'object', properties: {} },
      execute: () => {
        // What a release checks: without the empty bodies and dimensions it leaves out.
        const rack = releasedBodies(getRack() as RackRecord).rack as Rack;
        return {
          blockers: [...blockers()],
          issues: rackReleaseIssues(rack).slice(0, 8).map((issue) => `${issue.code} at ${issue.path}`),
          unmappedKnobs: listUnmappedKnobs(rack).map((knob) => `${knob.body} ${knob.dimensionId} ${knob.axis}`),
          sound: soundCheck(rack, playing()),
        };
      },
    },
    {
      name: 'preset.apply',
      kind: 'mutation',
      description: "Load a preset from presets.list into a module slot (kind module + body, dimension, slotId), a body (kind body + body) or the whole rack (kind rack): `library` for a published library's, none for the user's own. Replaces what is there; one undo step.",
      inputSchema: {
        type: 'object',
        required: ['kind', 'id'],
        properties: { ...TARGET_PROPERTIES, library: { type: 'string', minLength: 1 }, id: { type: 'string', minLength: 1 } },
      },
      precheck: (args: TargetArgs & { library?: string }) => {
        // The demo has no account: only the libraries' presets.
        if (!args.library && isDemoReadOnly()) return { ok: false, reason: DEMO_WRITE_CODE };
        const problem = targetProblem(getRack(), args);
        return problem ? { ok: false, reason: problem } : { ok: true };
      },
      execute: async (args: TargetArgs & { library?: string; id: string }, _ctx: unknown, meta: InvokeMeta) => {
        const target = targetOf(args)!;
        const moduleId = targetModuleId(getRack() as RackRecord, target);
        let preset;
        if (args.library) {
          const groups = await officialPresets({ kind: target.kind, moduleId, bodyKind: target.kind === 'body' ? target.body : undefined });
          const group = groups.find((g) => g.library.id === args.library && g.presets.some((p) => p.id === args.id));
          if (!group) throw new Error('presetNotFound');
          preset = await officialPreset(group.library, args.id);
        } else {
          const entry = (await listOrbiterPresets({ kind: target.kind, moduleId })).find((e) => e.id === args.id);
          if (!entry?.document || !fitsBody(entry.document, target.kind, target.kind === 'body' ? target.body : undefined)) throw new Error('presetNotFound');
          preset = entry.document;
        }
        // The slot may have taken another module while the preset was on its way: never load one module's preset into another.
        if (targetModuleId(getRack() as RackRecord, target) !== moduleId) throw new Error('slotChanged');
        // The rack as it is once the preset arrived, as the dialog does; checked and stored as one edit.
        const listed = args.library ? { library: args.library, id: args.id } : undefined;
        const loaded = loadedRack(getRack() as RackRecord, target, preset, listed);
        await invoke('rack.replace', { rack: loaded.rack }, meta);
        // Lane fitting lowered an instrument's Voices to make room: the assistant is told, as the dock shows it.
        return loaded.voices ? { loaded: preset.name, voices: loaded.voices } : { loaded: preset.name };
      },
    },
    {
      name: 'preset.save',
      kind: 'mutation',
      description: "Save a module slot (kind module + body, dimension, slotId), a body (kind body + body) or the whole rack (kind rack) as it is now, as a new preset in the user's own library. The Orbiter does not change; an undo does not remove the preset.",
      inputSchema: {
        type: 'object',
        required: ['kind', 'name'],
        properties: { ...TARGET_PROPERTIES, name: { type: 'string', minLength: 1, maxLength: PRESET_NAME_MAX } },
      },
      precheck: (args: TargetArgs & { name: string }) => {
        if (isDemoReadOnly()) return { ok: false, reason: DEMO_WRITE_CODE };
        if (!args.name.trim()) return { ok: false, reason: 'nameInvalid' };
        const problem = targetProblem(getRack(), args);
        return problem ? { ok: false, reason: problem } : { ok: true, willMutate: false };
      },
      execute: async (args: TargetArgs & { name: string }) => {
        const saved = await createOrbiterPreset(currentPreset(args.name.trim(), getRack() as RackRecord, targetOf(args)!));
        return { id: saved.id, name: saved.name };
      },
    },
  ];
}
