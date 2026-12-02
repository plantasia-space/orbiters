/**
 * @file src/ui/react/studio/session/studioSession.ts
 * @description The Studio's session: the document being edited, the view state the chrome renders
 * from, undo/redo, autosave, and the capability registry every edit goes through. Framework-free —
 * React reads the two stores with useSyncExternalStore and calls methods; nothing here touches the
 * DOM.
 *
 * The mechanics are the shared studio machinery (the same history, autosave state machine and
 * capability registry the Entangled World studio runs on). This file only says what an Orbiter
 * studio document is and which capabilities exist. Edits are capabilities so the UI and the
 * assistant go through one validated pipeline: `invoke('orbiter.rename', { name })` records an undo
 * step, applies the change and marks the draft dirty, whoever calls it.
 *
 * The document holds the Orbiter's name and cover and who it is shared with (the Release step), the
 * audio and world a preview opens with (the header's Preview menu), and the rack record the stage plays: per body, per dimension, a sound rack and a visual rack,
 * saved as the Orbiter's `orbiterSession` (orbiterRecord.ts). An Orbiter with no rack yet starts
 * from stageRack.ts's starting rack.
 *
 * The stage's picks (which body, and per body which dimension and axis) and its axis knobs are
 * capabilities too, defined in stageCapabilities.ts and registered here.
 *
 * Releasing is a capability too (`orbiter.release`): what stops a release (no name yet, a rack the
 * release gate refuses, an unmapped knob, no right to release) is its precheck, so the Release button and the assistant are refused for the same
 * reasons, and the page shows those reasons from `releaseBlockers`.
 */
import {
  cloneJson,
  createAutosaveSession,
  createHistory,
  createPatchStore,
  type AutosaveCtrl,
} from 'entangled-worlds-orbiters-shared/studio';
import { createCapabilityRegistry, type CapabilityDescriptor, type InvokeMeta, type InvokeMode, type JsonSchema } from 'plantasia.space-orchidea/capabilities';
import type { AssistantHistory } from 'plantasia.space-orchidea/assistant';

import { DEFAULT_DOCK_SIZE } from 'plantasia.space-design/react/module-drawer';
import { KINGDOM_VALUES } from 'plantasia.space-design/react/kingdoms';
import { DEFAULT_STEP, STEP_IDS, isStudioStep, type StudioStepId } from '../shell/studioSteps';
import { worldPlays } from '../rack/rackKinds';
import { DEFAULT_STAGE_SELECTION, listUnmappedKnobs, startingRack, type Rack, type StageSelection } from '../rack/stageRack';
import { releasedBodies } from '../../../../rack/bodies';
import { MAP_MODE_AT_REST, NO_MAP_DEVICES, type MapDevices, type MapModeView } from '../mappings/mapMode';
import { createStageCapabilities, rackReleaseIssues } from '../stage/stageCapabilities';
import { createAssistantCapabilities } from '../assistant/assistantCapabilities';
import { createAssistantSenses, type StudioEars } from '../assistant/assistantSenses';
import { tutorialSignal } from '../../../../utils/tutorialSignal';
import { RACK_ERRORS, type RackRecord } from '../../../../rack/index';
import type { AxisMapping, AxisMappings } from '../../../../audio/modules/axisMapping';

export const NAME_MAX_LENGTH = 30;
/** Letters, digits, spaces, `_` and `-` — the characters an Orbiter name has always allowed. */
export const NAME_PATTERN = '^[A-Za-z0-9 _-]*$';
/** The longest description an author can give an Orbiter (the API's own limit). */
export const DESCRIPTION_MAX_LENGTH = 280;
/**
 * A description as it is kept: a run of empty lines is one (the text is the author's, the height of
 * what shows it is not); the line after the run keeps its indent.
 */
export const tidyDescription = (text: string): string => text.replace(/(\r?\n[ \t]*){2,}\r?\n/g, '\n\n');
export { DEFAULT_DOCK_SIZE };
/** The libraries a regenerated name or cover is drawn from (not a property of the Orbiter). */
export const LIBRARY_SOURCES = KINGDOM_VALUES;
/** What someone the Orbiter is shared with may do: see it, release it, change it. */
export const SHARING_ROLES = Object.freeze(['viewer', 'publisher', 'editor']);

export type EntityRef = { id: string; title: string; imageUrl: string | null };
export type SharingRole = 'viewer' | 'publisher' | 'editor';
/**
 * Who else can open the Orbiter: only the roster (restricted), or anyone with the link in a role.
 */
export type SharingAccess = { isRestricted: boolean; publicRole: SharingRole | null };
export type SharingRoster = { editors: string[]; publishers: string[]; viewers: string[] };
/**
 * The Orbiter's Creative Commons licence: CC BY, or CC BY-NC with Noncommercial on. Null: none
 * chosen yet (an Orbiter made before licences existed).
 */
export type StudioLicence = { noncommercial: boolean };
export type StudioPerson = { id: string; name: string | null; handle: string | null; imageUrl: string | null };
/**
 * What the viewer may do to the Orbiter, as the API reports it. All false until it loads.
 */
export type StudioPermissions = { canManageRoles: boolean; canManageGeneralAccess: boolean; canPublish: boolean };
export interface StudioDoc {
  name: string;
  /** what the author says about the Orbiter, or how to play it */
  description: string;
  /** the stored `square-cover` image entry, and a URL to show it by */
  cover: { entry: { original: string; small?: string; mid?: string }; url: string | null } | null;
  /** what plays when someone opens this Orbiter */
  previewTrack: EntityRef | null;
  /** the world shown behind the body while previewing */
  previewWorld: EntityRef | null;
  access: SharingAccess;
  /** user ids by role; the owner is never on it */
  roster: SharingRoster;
  /** its Creative Commons licence; null until one is chosen */
  licence: StudioLicence | null;
  /** the rack record the stage plays and edits */
  rack: Rack;
}
export interface StudioView {
  step: StudioStepId;
  undoRedo: { canUndo: boolean; canRedo: boolean };
  status: { tone: string } | null;
  dockOpen: boolean;
  dockSize: number;
  dockTab: string;
  /** what the Dimensions tab shows: the picked body, all bodies, the orbit overview, or a Moon or Star the Orbiter doesn't have (its switch adds it) */
  dimensionsView: 'body' | 'all' | 'overview' | 'moon' | 'star';
  /**
   * what an empty World I was said to play (Audio or Notes), until an instrument is in it and says
   * so itself; never saved, so an Orbiter that opens with World I empty asks again
   */
  worldKind: 'audio' | 'notes' | null;
  /** where a regenerated name or cover is drawn from */
  librarySource: string;
  permissions: StudioPermissions;
  /** who owns the Orbiter (never on its roster) */
  ownerId: string | null;
  /** what is known about the owner and the roster */
  people: Record<string, StudioPerson>;
  /** how the last release went */
  release: 'idle' | 'releasing' | 'released' | 'failed';
  /** whether the Orbiter has been released (before it opened, or since) */
  released: boolean;
  /** why the last release failed (see `releaseErrorCode`) */
  releaseError: string | null;
  /** why the last save failed, in the same codes; null once one lands */
  saveError: string | null;
  /** the body, and per body the dimension and axis, picked on the stage */
  stage: StageSelection;
  /** the mappings muted for a listen (`mappingKey`): never saved with the Orbiter */
  mutedMappings: string[];
  /** the Mappings device's Map, and per dimension the axis or toggle picked for it */
  mapMode: MapModeView;
  /** the Mappings devices on screen, by mount: where each shows (map mode is live only there) */
  mapDevices: MapDevices;
}

/** A capability this file declares: its arguments are its input schema's, checked before it runs. */
type StudioDescriptor = CapabilityDescriptor<Record<string, unknown>, never>;
/** The document fields edited whole (one capability each). */
type DocFieldName = 'name' | 'description' | 'cover' | 'previewTrack' | 'previewWorld' | 'access' | 'roster' | 'licence';
/** A slot of a dimension's rack, as a session method names it. */
type SlotTarget = { body: string; dimension: string; slotId: string };

const keyOf = (doc: unknown): string => JSON.stringify(doc);

/** The `source` the assistant's loop (Orchidea) tags its calls with. */
const ASSISTANT_SOURCE = 'orchidea';

const ENTITY_SCHEMA: JsonSchema = {
  type: 'object',
  nullable: true,
  required: ['id', 'title'],
  properties: {
    id: { type: 'string', minLength: 1 },
    title: { type: 'string' },
    imageUrl: { type: 'string', nullable: true },
  },
};

const ID_LIST: JsonSchema = { type: 'array', items: { type: 'string', minLength: 1 } };

export const NO_PERMISSIONS: Readonly<StudioPermissions> = Object.freeze({ canManageRoles: false, canManageGeneralAccess: false, canPublish: false });

/** The roster's lists, lowest role first. */
export const ROSTER_LISTS = ['viewers', 'publishers', 'editors'] as const;

/**
 * A roster as the platform stores it: one role each (the highest, if listed twice), never the
 * owner, lists sorted.
 */
export function normalizeRoster(roster: SharingRoster, ownerId: string | null): SharingRoster {
  const roleOf = new Map<string, keyof SharingRoster>();
  ROSTER_LISTS.forEach((list) => roster[list].forEach((id) => id !== ownerId && roleOf.set(id, list)));
  const out: SharingRoster = { editors: [], publishers: [], viewers: [] };
  roleOf.forEach((list, id) => out[list].push(id));
  ROSTER_LISTS.forEach((list) => out[list].sort());
  return out;
}

/**
 * Access as the platform reads it: a restricted Orbiter has no public role.
 */
export function normalizeAccess(access: SharingAccess): SharingAccess {
  return { isRestricted: access.isRestricted, publicRole: access.isRestricted ? null : access.publicRole };
}

/** An empty document: what the Studio shows until the Orbiter loads. */
export function emptyStudioDoc(name = ''): StudioDoc {
  return {
    name,
    description: '',
    cover: null,
    previewTrack: null,
    previewWorld: null,
    access: { isRestricted: true, publicRole: null },
    roster: { editors: [], publishers: [], viewers: [] },
    licence: null,
    rack: startingRack(),
  };
}

export type ReleaseBlocker = 'name' | 'cover' | 'firstInstrument' | 'trackPlace' | 'audioPlace' | 'rack' | 'unmapped' | 'permission';

/**
 * Why this document cannot be released now, in the order they should be fixed; empty when it can.
 * `name`: it has no name yet (named at the top of Release). `cover`: a first release has no cover (set next to
 * the name); an Orbiter released before covers were asked for releases its changes without one. `trackPlace`: a track instrument sits outside World
 * I (a rack from before the one-track rule). `audioPlace`: an Audio Orbiter (World I plays the track) holds
 * an instrument in II or III (a rack from before the Audio / Notes rule). `firstInstrument`: World I holds
 * no instrument (emptied while II or III still play, or never filled). `rack`: the rack breaks another rule a release holds it
 * to (`rackReleaseIssues`). `unmapped`: a knob of a dimension that is on drives nothing
 * (`listUnmappedKnobs`): an Orbiter missing one is a broken instrument. `permission`: this viewer may not release it.
 * @param orbiter what this viewer may do, and whether the Orbiter has been released before
 */
export function releaseBlockers(doc: StudioDoc, { permissions, released }: { permissions: StudioPermissions; released: boolean }): ReleaseBlocker[] {
  const blockers: ReleaseBlocker[] = [];
  if (!doc.name.trim()) blockers.push('name');
  if (!doc.cover && !released) blockers.push('cover');
  // What is checked is what goes out: without the empty bodies the release leaves out.
  const rack = rackAsReleased(doc.rack);
  const issues = rackReleaseIssues(rack);
  const placed: readonly string[] = [RACK_ERRORS.TRACK_OUTSIDE_FIRST, RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT];
  // World I's empty rack: too short and without its instrument, said once as what to add.
  const firstEmpty = (issue: (typeof issues)[number]) => issue.path === 'bodies.world.dimensions[0].sound.rack'
    && (issue.code === RACK_ERRORS.INSTRUMENT_REQUIRED || issue.code === RACK_ERRORS.RACK_TOO_SHORT);
  if (issues.some(firstEmpty)) blockers.push('firstInstrument');
  if (issues.some((issue) => issue.code === RACK_ERRORS.TRACK_OUTSIDE_FIRST)) blockers.push('trackPlace');
  if (issues.some((issue) => issue.code === RACK_ERRORS.AUDIO_ORBITER_INSTRUMENT)) blockers.push('audioPlace');
  if (issues.some((issue) => !placed.includes(issue.code) && !firstEmpty(issue))) blockers.push('rack');
  if (listUnmappedKnobs(rack).length) blockers.push('unmapped');
  if (!permissions.canPublish) blockers.push('permission');
  return blockers;
}

/**
 * The rack as a release sends it out: an empty Moon or Star and a body's empty last dimensions are left out
 * (`releasedBodies`).
 */
export function rackAsReleased(rack: Rack): Rack {
  return rack ? (releasedBodies(rack as RackRecord).rack as Rack) : rack;
}

/**
 * A failed release as a short code the page can word: `name:<reason>` for a name the save refused
 * (empty | taken | protected), `session:unreadable` for a stored session the save will not write over, else the API's message key, else the error's message.
 */
function releaseErrorCode(error: unknown): string {
  const err = error as { reason?: unknown; name?: unknown; message?: string; body?: { code?: unknown; message?: string } | null } | null | undefined;
  if (typeof err?.reason === 'string') return `name:${err.reason}`;
  if (err?.name === 'SessionUnreadableError') return 'session:unreadable';
  // The API words this one as a sentence, for root's form; its code is what the Studio words.
  if (err?.body?.code === 'orbiterLimitReached') return 'orbiterLimitReached';
  return err?.body?.message || err?.message || String(error);
}

/** The options of {@link createStudioSession}. */
export interface StudioSessionOptions {
  initialDoc: StudioDoc;
  /** Saves a draft; throw to fail. */
  persist: (doc: StudioDoc) => Promise<unknown> | unknown;
  /** Releases the saved Orbiter; throw to fail. */
  release?: () => Promise<unknown>;
  /** Whether there is anything to save to; a save is refused (not failed) while there is not. */
  canSave?: () => boolean;
  initialView?: Partial<StudioView>;
  maxHistory?: number;
}

export function createStudioSession({
  initialDoc,
  persist,
  release = async () => {
    throw new Error('Nothing to release');
  },
  canSave = () => true,
  initialView = {},
  maxHistory = 60,
}: StudioSessionOptions) {
  const docStore = createPatchStore<{ doc: StudioDoc }>({ doc: cloneJson(initialDoc) });
  const view = createPatchStore<StudioView>(
    ({
      step: DEFAULT_STEP,
      undoRedo: { canUndo: false, canRedo: false },
      status: null,
      dockOpen: true,
      dockSize: DEFAULT_DOCK_SIZE,
      dockTab: 'modules',
      dimensionsView: 'body',
      worldKind: null,
      librarySource: LIBRARY_SOURCES[0],
      permissions: NO_PERMISSIONS,
      ownerId: null,
      people: {},
      release: 'idle',
      released: false,
      releaseError: null,
      saveError: null,
      stage: DEFAULT_STAGE_SELECTION,
      mutedMappings: [],
      mapMode: MAP_MODE_AT_REST,
      mapDevices: NO_MAP_DEVICES,
      ...initialView,
    }),
  );
  if (!isStudioStep(view.getSnapshot().step)) view.patch({ step: DEFAULT_STEP });

  const getDoc = () => docStore.getSnapshot().doc;
  const setDoc = (doc: StudioDoc) => {
    docStore.patch({ doc });
    // What an empty World was said to play holds until an instrument is in it, whatever put it there
    // (the drawer, undo, the assistant): with every instrument taken out again, the rack asks afresh.
    if (view.getSnapshot().worldKind && worldPlays(doc.rack)) view.patch({ worldKind: null });
  };

  /** The autosave's own state (dirty, saving), read to tell whether anything is left unsaved. */
  const autosaveHolder: Partial<AutosaveCtrl> = {};
  const autosave = createAutosaveSession(
    autosaveHolder as AutosaveCtrl,
    {
      // Only when the tone changes: each keystroke of a description marks the draft dirty again.
      setHeaderStatus: (status) => {
        if (view.getSnapshot().status?.tone !== status?.tone) view.patch({ status });
      },
      flushAutosave: () => save({ manual: false }),
    },
  );

  const stage = createStageCapabilities({
    getRack: () => getDoc().rack,
    setRack: (rack) => setDoc({ ...getDoc(), rack }),
    getStage: () => view.getSnapshot().stage,
    setStage: (next) => view.patch({ stage: next }),
    markDirty: () => autosave.markDirty(),
    getMuted: () => view.getSnapshot().mutedMappings,
    setMuted: (mutedMappings) => view.patch({ mutedMappings: [...mutedMappings] }),
  });

  const history = createHistory<StudioDoc>({
    snapshot: () => cloneJson(getDoc()),
    restore: setDoc,
    maxHistory,
    onChange: ({ canUndo, canRedo }, action) => {
      // Only when one flips: a new object every change would wake the whole shell on each knob move.
      const was = view.getSnapshot().undoRedo;
      if (was?.canUndo !== canUndo || was?.canRedo !== canRedo) view.patch({ undoRedo: { canUndo, canRedo } });
      // A new step drops what could be redone, the requests' redo places with it.
      if (action === 'push' || action === 'clear') redoSteps.clear();
      if (action === 'undo' || action === 'redo') {
        fieldTurn = null;
        // History moved under an open assistant request: its next write takes a fresh step.
        if (assistantTurn) assistantTurn.marker = null;
        stage.endTurn();
        stage.reconcile();
        autosave.markDirty();
      }
    },
  });

  /**
   * The field being typed in. Text is written as it is typed (`preview`), so autosave keeps it; the
   * first change takes the undo step and the rest of the typing joins it, until the field is left
   * (`commit`) or anything else takes a step. Only the Studio's own field types: any other caller's
   * edit is a step of its own.
   */
  let fieldTurn: string | null = null;

  /** A reversible edit of one document field: an undo step, the change, a dirty draft. */
  const docField = <K extends DocFieldName>(
    field: K,
    {
      allowed = () => true,
      normalize = (v) => v,
    }: { allowed?: (permissions: StudioPermissions) => boolean; normalize?: (value: StudioDoc[K]) => StudioDoc[K] } = {},
  ) => ({
    kind: 'mutation' as const,
    reversible: true,
    precheck: (args: Record<K, StudioDoc[K]>, _ctx: unknown, meta?: InvokeMeta) => {
      // A release is of what was saved for it: nothing changes under it.
      if (view.getSnapshot().release === 'releasing') return { ok: false, reason: 'releasing' };
      const inTurn = fieldTurn === field && meta?.source === 'ui';
      return allowed(view.getSnapshot().permissions)
        ? { ok: true, willMutate: !inTurn && keyOf(normalize(args[field])) !== keyOf(getDoc()[field]) }
        : { ok: false, reason: 'permission' };
    },
    execute: (args: Record<K, StudioDoc[K]>, _ctx: unknown, meta?: InvokeMeta) => {
      const next = normalize(args[field]);
      const changed = keyOf(next) !== keyOf(getDoc()[field]);
      // A turn opens with the change that took its step, and closes on anything but more typing.
      if (meta?.mode !== 'preview' || meta?.source !== 'ui') fieldTurn = null;
      else if (changed) fieldTurn = field;
      if (!changed) return;
      setDoc({ ...getDoc(), [field]: cloneJson(next) });
      autosave.markDirty();
    },
  });

  /**
   * One assistant request is one undo step. While a request is open, only the assistant's writes
   * join its step (the person's own edits meanwhile keep a step each). The step is remembered by its
   * snapshot, and follows it through undo and redo, so the request can be undone while it is the
   * newest step. If the person edits in the middle of a request, the assistant's next write opens a
   * fresh step (the request's step is then that newest one).
   */
  let assistantTurn: { requestId: string; marker: object | null } | null = null;
  /** requestId → its step's snapshot on the undo stack. */
  const assistantSteps = new Map<string, object | undefined>();
  /** requestId → its snapshot on the redo stack, after a plain undo. */
  const redoSteps = new Map<string, object | undefined>();
  /** A new document each hydrate: what was asked about the old one must not land in it. */
  let docGeneration = 0;

  const undoTop = () => history.stacks.undo[history.stacks.undo.length - 1];
  const redoTop = () => history.stacks.redo[history.stacks.redo.length - 1];
  const ownerOf = (map: Map<string, object | undefined>, snapshot: object | undefined): string | null => {
    for (const [requestId, marker] of map) if (marker === snapshot) return requestId;
    return null;
  };
  /** Undo and redo that carry a request's step across the two stacks. */
  const undoStep = () => {
    const top = undoTop();
    if (!history.undo()) return false;
    const owner = ownerOf(assistantSteps, top);
    if (owner) {
      assistantSteps.delete(owner);
      redoSteps.set(owner, redoTop());
    }
    return true;
  };
  const redoStep = () => {
    const top = redoTop();
    if (!history.redo()) return false;
    const owner = ownerOf(redoSteps, top);
    if (owner) {
      redoSteps.delete(owner);
      assistantSteps.set(owner, undoTop());
    }
    return true;
  };

  /** The voice's probes, once the Studio's engine is there (`setEars`): what the assistant hears and reads the load with. */
  let ears: StudioEars | null = null;

  const capabilities = createCapabilityRegistry<Record<string, unknown>>({
    ctx: {
      pushHistory: (meta: InvokeMeta) => {
        fieldTurn = null;
        if (assistantTurn && meta?.source === ASSISTANT_SOURCE) {
          if (assistantTurn.marker && undoTop() === assistantTurn.marker) return;
          history.push();
          assistantTurn.marker = undoTop() ?? null;
          return;
        }
        history.push();
      },
    },
  });

  /** The assistant's `history` (Orchidea's host contract): begin, end, undo a whole request. */
  const assistantHistory: Required<AssistantHistory> = {
    begin: ({ requestId }) => {
      fieldTurn = null;
      stage.endTurn();
      assistantTurn = { requestId, marker: null };
    },
    end: ({ requestId }) => {
      if (assistantTurn?.requestId !== requestId) return;
      if (assistantTurn.marker) {
        assistantSteps.set(requestId, assistantTurn.marker);
        // Only the last few are kept: an older request is long buried under later steps.
        if (assistantSteps.size > 20) assistantSteps.delete(assistantSteps.keys().next().value as string);
      }
      assistantTurn = null;
    },
    undoGroup: (requestId) => {
      const marker = assistantSteps.get(requestId);
      if (!marker) throw Object.assign(new Error('That request left nothing to undo.'), { code: 'NOTHING_TO_UNDO' });
      if (history.stacks.undo[history.stacks.undo.length - 1] !== marker) {
        throw Object.assign(new Error('Later changes are in the way: undo those first.'), { code: 'NOT_NEWEST' });
      }
      if (view.getSnapshot().release === 'releasing') {
        throw Object.assign(new Error('The Orbiter is being released.'), { code: 'RELEASING' });
      }
      undoStep();
    },
  };
  const ownDescriptors: StudioDescriptor[] = [
    {
      name: 'orbiter.rename',
      description: 'Rename the Orbiter being edited.',
      inputSchema: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', maxLength: NAME_MAX_LENGTH, pattern: NAME_PATTERN } },
      },
      ...docField('name'),
    },
    {
      name: 'orbiter.describe',
      description: "Set the Orbiter's description: what it is, or how to play it. Empty clears it.",
      inputSchema: {
        type: 'object',
        required: ['description'],
        properties: { description: { type: 'string', maxLength: DESCRIPTION_MAX_LENGTH } },
      },
      ...docField('description', { normalize: tidyDescription }),
    },
    {
      name: 'orbiter.setCover',
      description: "Set the Orbiter's square cover to an uploaded image.",
      inputSchema: {
        type: 'object',
        required: ['cover'],
        properties: {
          cover: {
            type: 'object',
            nullable: true,
            required: ['entry'],
            properties: {
              entry: { type: 'object', required: ['original'], properties: { original: { type: 'string', minLength: 1 } } },
              url: { type: 'string', nullable: true },
            },
          },
        },
      },
      ...docField('cover'),
    },
    {
      name: 'orbiter.setPreviewTrack',
      description: 'Choose the audio that plays when someone opens this Orbiter (preview only).',
      inputSchema: { type: 'object', required: ['previewTrack'], properties: { previewTrack: ENTITY_SCHEMA } },
      ...docField('previewTrack'),
    },
    {
      name: 'orbiter.setPreviewWorld',
      description: 'Choose the Entangled World shown behind the body while previewing.',
      inputSchema: { type: 'object', required: ['previewWorld'], properties: { previewWorld: ENTITY_SCHEMA } },
      ...docField('previewWorld'),
    },
    {
      name: 'orbiter.setAccess',
      // Who else can open the Orbiter: seen by other people.
      risk: 'others',
      description:
        'Set who else can open the Orbiter: restricted to the people it is shared with, or anyone with the link in a role. Owner only.',
      inputSchema: {
        type: 'object',
        required: ['access'],
        properties: {
          access: {
            type: 'object',
            required: ['isRestricted', 'publicRole'],
            properties: {
              isRestricted: { type: 'boolean' },
              publicRole: { type: 'string', nullable: true, enum: [...SHARING_ROLES, null] },
            },
          },
        },
      },
      ...docField('access', { allowed: (p) => p.canManageGeneralAccess, normalize: normalizeAccess }),
    },
    {
      name: 'orbiter.setLicence',
      // What others may do with the Orbiter's settings and patches: a grant of rights.
      risk: 'others',
      description:
        'Set the Orbiter\'s Creative Commons licence: CC BY (noncommercial false) or CC BY-NC (noncommercial true). Owner only.',
      inputSchema: {
        type: 'object',
        required: ['licence'],
        properties: {
          licence: { type: 'object', required: ['noncommercial'], properties: { noncommercial: { type: 'boolean' } } },
        },
      },
      ...docField('licence', {
        allowed: (p) => p.canManageGeneralAccess,
        normalize: (licence) => (licence ? { noncommercial: Boolean(licence.noncommercial) } : null),
      }),
    },
    {
      name: 'orbiter.setRoles',
      // Who else can open the Orbiter: seen by other people.
      risk: 'others',
      description:
        'Set who the Orbiter is shared with, as user ids by role (one role each; the owner is never listed). Owner and editors.',
      inputSchema: {
        type: 'object',
        required: ['roster'],
        properties: {
          roster: {
            type: 'object',
            required: ['editors', 'publishers', 'viewers'],
            properties: { editors: ID_LIST, publishers: ID_LIST, viewers: ID_LIST },
          },
        },
      },
      ...docField('roster', {
        allowed: (p) => p.canManageRoles,
        normalize: (roster) => normalizeRoster(roster, view.getSnapshot().ownerId),
      }),
    },
    {
      name: 'orbiter.release',
      kind: 'mutation',
      // It plays for everyone its access allows.
      risk: 'others',
      description:
        'Save the Orbiter and release it, so it plays for everyone its access allows. Needs a name, a cover on its first release, a rack the release gate accepts, every knob of a dimension that is on mapped (an empty Moon or Star, and the empty last dimensions of a body, are taken out first, one undo step), and the right to release (owner or publisher).',
      inputSchema: { type: 'object', properties: {} },
      precheck: () => {
        if (view.getSnapshot().release === 'releasing') return { ok: false, reason: 'releasing' };
        const [blocker] = releaseBlockers(getDoc(), view.getSnapshot());
        return blocker ? { ok: false, reason: blocker } : { ok: true };
      },
      execute: () => runRelease(),
    },
    {
      name: 'studio.setLibrarySource',
      kind: 'mutation',
      description: 'Choose the library a regenerated name or cover is drawn from.',
      inputSchema: {
        type: 'object',
        required: ['source'],
        properties: { source: { type: 'string', enum: [...LIBRARY_SOURCES] } },
      },
      execute: ({ source }: { source: string }) => view.patch({ librarySource: source }),
    },
    {
      name: 'studio.setStep',
      kind: 'mutation',
      description: 'Switch the Studio to one of its three steps.',
      inputSchema: {
        type: 'object',
        required: ['step'],
        properties: { step: { type: 'string', enum: [...STEP_IDS] } },
      },
      execute: ({ step }: { step: StudioStepId }) => {
        view.patch({ step });
        if (step === 'visual') tutorialSignal('orbiter-visuals-opened');
      },
    },
    {
      name: 'studio.getState',
      kind: 'query',
      description: 'The document being edited, the active step and what is picked on the stage.',
      inputSchema: { type: 'object', properties: {} },
      execute: () => ({
        doc: cloneJson(getDoc()),
        step: view.getSnapshot().step,
        stage: cloneJson(view.getSnapshot().stage),
      }),
    },
  ];
  // The declared arguments are each capability's input schema's, which the registry checks first.
  capabilities.registerAll([
    ...(ownDescriptors as CapabilityDescriptor<Record<string, unknown>>[]),
    ...stage.descriptors,
    ...createAssistantCapabilities({
      getRack: () => getDoc().rack,
      invoke: (name, args, meta) => capabilities.invoke(name, args, meta),
      blockers: () => releaseBlockers(getDoc(), view.getSnapshot()),
      lead: () => ears?.lead() ?? null,
      playing: () => ears?.playing?.() ?? null,
    }),
    ...createAssistantSenses({ getRack: () => getDoc().rack, getEars: () => ears }),
  ]);

  /** The save being written, so a release can wait for it rather than race it. */
  let inFlight: Promise<unknown> | null = null;
  /** Why the last save failed — a release that could not save says so. */
  let lastSaveError: unknown = null;

  async function save({ manual = true }: { manual?: boolean } = {}): Promise<boolean> {
    if (!canSave()) return false;
    if (!autosave.tryBegin({ manual })) return false;
    const doc = cloneJson(getDoc());
    const key = keyOf(doc);
    const begin = autosave.checkDedupAndBegin({ manual, currentDraftKey: key });
    if (!begin.proceed) return begin.result;
    try {
      inFlight = Promise.resolve(persist(doc));
      await inFlight;
      autosave.markSaved(key);
      lastSaveError = null;
      if (view.getSnapshot().saveError) view.patch({ saveError: null });
      autosave.settleAfterApi({ manual });
      return true;
    } catch (err) {
      console.warn('[Studio] draft save failed', err);
      lastSaveError = err;
      view.patch({ saveError: releaseErrorCode(err) });
      autosave.settleAfterApi({ manual });
      // After the settle, so the failure is what the dot shows (the settle re-syncs to "unsaved").
      autosave.setStatus('Save failed', 'error');
      return false;
    } finally {
      inFlight = null;
    }
  }

  /**
   * Replace the document without an undo step — for data that arrives after the Studio opened
   * (the Orbiter finishing loading). Resets history and re-arms autosave on the new baseline.
   */
  function hydrate(doc: StudioDoc): void {
    autosave.clearTimer();
    fieldTurn = null;
    // A new document, a new history: no request of the old one can be undone here.
    // A request still open on the old document is closed: it no longer groups, and its tools are
    // refused (see `docGeneration`).
    assistantTurn = null;
    assistantSteps.clear();
    redoSteps.clear();
    docGeneration += 1;
    stage.endTurn();
    setDoc(cloneJson(doc));
    stage.reconcile();
    history.clear();
    autosave.arm(keyOf(getDoc()));
    autosave.syncStatus();
  }

  /** Save first — a release is of what is stored — then release; the view carries the outcome. */
  async function runRelease(): Promise<boolean> {
    // Checked again here: the precheck is awaited, so two quick calls can both pass it.
    if (view.getSnapshot().release === 'releasing') return false;
    view.patch({ release: 'releasing', releaseError: null });
    try {
      // An empty Moon or Star (and a body's empty last dimensions) is not released: taken out first, one
      // undo step, so what is saved is what is released.
      const { rack, dropped } = releasedBodies(getDoc().rack as RackRecord);
      if (dropped.bodies.length || dropped.dimensions.length) capabilities.invokeSync('rack.replace', { rack }, { source: 'ui' });
      // A save already on its way would refuse a second one; let it land, then save what is here now.
      while (inFlight) await inFlight.catch(() => {});
      lastSaveError = null;
      if (!(await save({ manual: true }))) throw lastSaveError ?? new Error('Save failed');
      // Another Orbiter opened while this one saved: do not release whatever is open now.
      if (view.getSnapshot().release !== 'releasing') return false;
      await release();
      if (view.getSnapshot().release !== 'releasing') return false;
      view.patch({ release: 'released', released: true });
      tutorialSignal('orbiter-released');
      return true;
    } catch (err) {
      console.warn('[Studio] release failed', err);
      view.patch({ release: 'failed', releaseError: releaseErrorCode(err) });
      return false;
    }
  }

  hydrate(initialDoc);

  return {
    docStore,
    view,
    capabilities,
    assistantHistory,
    /**
     * Hand over the voice's probes (the Studio, once its engine is there); returns the hand-back.
     */
    setEars: (next: StudioEars) => {
      ears = next;
      return () => {
        if (ears === next) ears = null;
      };
    },
    getDoc,
    hydrate,
    save,
    /** An edit not saved yet: waiting for autosave, being saved, or left by a save that failed. */
    hasUnsavedChanges: () => Boolean(autosaveHolder.autosave?.dirty || autosaveHolder.autosave?.inFlight),
    // Not while a release is on its way: it is of what was saved for it, and a shortcut reaches
    // here whatever the page shows.
    undo: () => (view.getSnapshot().release === 'releasing' ? false : undoStep()),
    redo: () => (view.getSnapshot().release === 'releasing' ? false : redoStep()),
    /** Which document is loaded: changes each time another one is. */
    docGeneration: () => docGeneration,
    rename: (name: string) => capabilities.invokeSync('orbiter.rename', { name }, { source: 'ui' }),
    /** `preview` while it is being typed; leaving the field commits it. */
    describe: (description: string, mode: InvokeMode = 'commit') =>
      capabilities.invokeSync('orbiter.describe', { description }, { source: 'ui', mode }),
    setCover: (cover: StudioDoc['cover']) => capabilities.invokeSync('orbiter.setCover', { cover }, { source: 'ui' }),
    setPreviewTrack: (previewTrack: EntityRef | null) =>
      capabilities.invokeSync('orbiter.setPreviewTrack', { previewTrack }, { source: 'ui' }),
    setPreviewWorld: (previewWorld: EntityRef | null) =>
      capabilities.invokeSync('orbiter.setPreviewWorld', { previewWorld }, { source: 'ui' }),
    setAccess: (access: SharingAccess) => capabilities.invokeSync('orbiter.setAccess', { access }, { source: 'ui' }),
    setRoster: (roster: SharingRoster) => capabilities.invokeSync('orbiter.setRoles', { roster }, { source: 'ui' }),
    setLicence: (licence: StudioLicence) => capabilities.invokeSync('orbiter.setLicence', { licence }, { source: 'ui' }),
    release: () => capabilities.invoke('orbiter.release', {}, { source: 'ui' }),
    /**
     * The Orbiter being edited changed (null: none yet): what the viewer may do to it, its owner, the
     * people its read names and whether it was released. Any release in progress or reported
     * belonged to the previous one.
     */
    setOrbiter: (orbiter: { permissions: StudioPermissions, ownerId: string | null, people: Record<string, StudioPerson>, released?: boolean } | null) =>
      view.patch({
        permissions: { ...NO_PERMISSIONS, ...orbiter?.permissions },
        ownerId: orbiter?.ownerId ?? null,
        people: { ...orbiter?.people },
        release: 'idle',
        released: Boolean(orbiter?.released),
        releaseError: null,
        // What the last Orbiter's empty World I was said to play is not this one's.
        worldKind: null,
      }),
    /**
     * Remember someone picked to share with, so they keep their name wherever they are shown. The
     * sharing card hands a person as it shows one: the same fields, any but the id possibly left out.
     */
    rememberPerson: (person: Pick<StudioPerson, 'id'> & Partial<StudioPerson>) =>
      view.patch({ people: { ...view.getSnapshot().people, [person.id]: person as StudioPerson } }),
    setLibrarySource: (source: string) => capabilities.invokeSync('studio.setLibrarySource', { source }, { source: 'ui' }),
    setStep: (step: StudioStepId) => capabilities.invokeSync('studio.setStep', { step }, { source: 'ui' }),
    selectBody: (body: string) => capabilities.invokeSync('studio.selectBody', { body }, { source: 'ui' }),
    /** Pick a dimension of `body` (the picked body when omitted), which also makes it the picked body. */
    selectDimension: (dimension: string, body?: string) => capabilities.invokeSync('studio.selectDimension', body ? { dimension, body } : { dimension }, { source: 'ui' }),
    selectAxis: (axis: string) => capabilities.invokeSync('studio.selectAxis', { axis }, { source: 'ui' }),
    /**
     * Set what a dimension's axes drive (all three at once): `preview` while a mapping's handle is
     * dragged, `commit` when it lands (and for an add or a remove).
     */
    setAxisMappings: (target: { body: string, dimension: string, mappings: AxisMappings }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setAxisMappings', target, { source: 'ui', mode }),
    /**
     * Map a parameter to an axis; it starts at the parameter's full range unless one is given. A
     * two-state switch starts at the middle of the travel, or at `threshold` (`inverse`: on below it).
     */
    addAxisMapping: (target: { body: string, dimension: string, axis: string, mapping: { module: string, parameter: string, threshold?: number, inverse?: boolean } & Partial<Pick<AxisMapping, 'min' | 'equilibrium' | 'max' | 'curveLow' | 'curveHigh'>> }) => capabilities.invokeSync('rack.addAxisMapping', target, { source: 'ui' }),
    /**
     * Move a mapping's ends, resting point or curves: `preview` while a handle is dragged, `commit`
     * when it lands.
     */
    editAxisMapping: (target: { body: string, dimension: string, module: string, parameter: string, edit: object }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.editAxisMapping', target, { source: 'ui', mode }),
    /**
     * Let an axis go of a parameter; `value`, when given, is where the parameter stays.
     */
    removeAxisMapping: (target: { body: string, dimension: string, module: string, parameter: string, value?: number }) => capabilities.invokeSync('rack.removeAxisMapping', target, { source: 'ui' }),
    /**
     * Move a mapping to another axis of its dimension, as it is.
     */
    moveAxisMapping: (target: { body: string, dimension: string, module: string, parameter: string, axis: string }) => capabilities.invokeSync('rack.moveAxisMapping', target, { source: 'ui' }),
    /**
     * Mute a mapping for a listen, or unmute it (never saved).
     */
    muteAxisMapping: (target: { body: string, dimension: string, module: string, parameter: string, muted: boolean }) => capabilities.invokeSync('studio.muteAxisMapping', target, { source: 'ui' }),
    /**
     * Name an axis; null or empty clears the name.
     */
    setAxisName: (target: { body: string, dimension: string, axis: string, name: string | null }) => capabilities.invokeSync('rack.setAxisName', target, { source: 'ui' }),
    /**
     * Set one of the nine LFOs of the bank (the fields given); one undo step.
     */
    setLfo: (target: { lfo: string, rateIn?: string, hz?: number, beats?: string, octave?: number, shape?: number, depth?: number }) => capabilities.invokeSync('rack.setLfo', target, { source: 'ui' }),
    /**
     * Set the Orbiter's key, tempo or launch grid (the fields given; null clears one); `preview`
     * while a value is dragged, one undo step per edit.
     */
    setPlay: (change: { tonality?: { root: number, scale: string | null } | null, tempo?: number | null, launchGrid?: string | null }, mode: 'preview' | 'commit' = 'commit') => capabilities.invokeSync('rack.setPlay', change, { source: 'ui', mode }),
    /**
     * Set which LFO a World axis reads and its Offset (the fields given); one undo step.
     */
    setAxisLfo: (target: { dimension: string, axis: string, input?: string, offset?: number }) => capabilities.invokeSync('rack.setAxisLfo', target, { source: 'ui' }),
    /**
     * Name a toggle; null or empty clears the name.
     */
    setToggleName: (target: { body: string, dimension: string, axis: string, line?: number, name: string | null }) => capabilities.invokeSync('rack.setToggleName', target, { source: 'ui' }),
    /**
     * Let a toggle drive a parameter: flip a switch (a live off / on parameter, or `bypass`), or set a
     * number (its maximum, or `on`).
     */
    addToggleMapping: (target: { body: string, dimension: string, axis: string, line?: number, mapping: { module: string, parameter: string, inverse?: boolean, on?: number } }) => capabilities.invokeSync('rack.addToggleMapping', target, { source: 'ui' }),
    /**
     * What toggle on sets: for a switch `inverse` true sets it off; for a number `on` is the value
     * (null: its maximum again).
     */
    editToggleMapping: (target: { body: string, dimension: string, module: string, parameter: string, inverse?: boolean, on?: number | null }) => capabilities.invokeSync('rack.editToggleMapping', target, { source: 'ui' }),
    removeToggleMapping: (target: { body: string, dimension: string, module: string, parameter: string }) => capabilities.invokeSync('rack.removeToggleMapping', target, { source: 'ui' }),
    setDimensionEnabled: (target: { body: string, dimension: string, enabled: boolean }) => capabilities.invokeSync('rack.setDimensionEnabled', target, { source: 'ui' }),
    /**
     * Add the Moon or the Star, or remove it with everything in it.
     */
    setBody: (target: { body: 'moon' | 'star', present: boolean }) => capabilities.invokeSync('rack.setBody', target, { source: 'ui' }),
    setRouting: (target: { body: string, stages: string[][] }) => capabilities.invokeSync('rack.setRouting', target, { source: 'ui' }),
    /**
     * Add a module to a dimension's chain; resolves to the new slot's id.
     */
    addModule: (target: { body: string, dimension: string, moduleId: string, index?: number, dropNotes?: boolean }) => capabilities.invokeSync('rack.addModule', target, { source: 'ui' }) as string,
    /**
     * `dropNotes`: the note chain in front goes too, when the instrument it plays into goes.
     */
    removeModule: (target: { body: string, dimension: string, slotId: string, dropNotes?: boolean }) => capabilities.invokeSync('rack.removeModule', target, { source: 'ui' }),
    moveModule: (target: { body: string, dimension: string, slotId: string, index: number }) => capabilities.invokeSync('rack.moveModule', target, { source: 'ui' }),
    /**
     * Fold a module to its column in the drawer, or open it (`module`: a slot id, or `axes`).
     */
    foldModule: (target: { body: string, dimension: string, module: string, folded: boolean }) => capabilities.invokeSync('rack.foldModule', target, { source: 'ui' }),
    /**
     * `dropNotes`: the note chain in front goes too, when a track instrument takes a notes one's place.
     */
    replaceModule: (target: { body: string, dimension: string, slotId: string, moduleId: string, dropNotes?: boolean }) => capabilities.invokeSync('rack.replaceModule', target, { source: 'ui' }),
    /** Replace the complete rack as one undoable preset load. */
    replaceRack: (rack: Rack) => capabilities.invokeSync('rack.replace', { rack }, { source: 'ui' }),
    /**
     * The look a dimension shows (Visual step): its Panel's theme, a colour or a font of its own (null
     * back to the theme), its Ring, and tying or untying either part. A colour drag or a Ring knob turn
     * is `preview` while it moves, `commit` when it lets go.
     */
    setLookTheme: (target: { body: string, dimension: string, theme: string | null }) => capabilities.invokeSync('look.setTheme', target, { source: 'ui' }),
    setLookColor: (target: { body: string, dimension: string, color: 'primary' | 'secondary' | 'highlight', value: string | null }, mode: 'preview' | 'commit' = 'commit') => capabilities.invokeSync('look.setColor', target, { source: 'ui', mode }),
    setLookFont: (target: { body: string, dimension: string, font: 'title' | 'body', value: string | null }) => capabilities.invokeSync('look.setFont', target, { source: 'ui' }),
    /**
     * @param {{ body: string, dimension: string, ring: { on?: boolean, color?: string | null, amplitude?: number, radius?: number, tilt?: number } }} target
     * @param {'preview' | 'commit'} [mode]
     */
    tieLook: (target: { body: string, dimension: string, part: 'panel' | 'ring', tied: boolean }) => capabilities.invokeSync('look.tie', target, { source: 'ui' }),
    /**
     * Set a module's parameter: `preview` while a knob turns, `commit` when it lets go.
     */
    setModuleParam: (target: { body: string, dimension: string, slotId: string, key: string, value: number | string }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setModuleParam', target, { source: 'ui', mode }),
    /**
     * Set several parameters of one module at once (a pattern drawn across steps): one gesture, one undo step.
     */
    setModuleParams: (target: { body: string, dimension: string, slotId: string, values: Record<string, number | string>, turn?: string }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setModuleParams', target, { source: 'ui', mode }),
    /**
     * Set one clip of a World dimension's clip set (null empties its place; no `place`: the playing
     * clip's): `preview` while a gesture runs, `commit` when it ends, one undo step.
     */
    setClip: (target: { body: 'world', dimension: string, clip: object | null, place?: number, turn?: string }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setClip', target, { source: 'ui', mode }),
    /**
     * Set a World dimension's whole clip set (a launch named, a clip renamed, moved or emptied): one undo
     * step, none with `launch` (the launcher's write once a launch is made).
     */
    setClips: (target: { body: 'world', dimension: string, clips: object, launch?: boolean, turn?: string }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setClips', target, { source: 'ui', mode }),
    /**
     * Set a sequencer's content (a Drum Sequencer's beats, a Step Sequencer's patterns), with `values` of
     * the same module when given: `preview` while a gesture runs, `commit` when it ends, one undo step.
     */
    setPattern: (target: { body: string, dimension: string, slotId: string, pattern: object, values?: object, turn?: string }, mode: 'preview' | 'commit') =>
      capabilities.invokeSync('rack.setPattern', target, { source: 'ui', mode }),
    /**
     * Set what a slot plays besides its values (a Sampler's instrument): one undo step.
     */
    setAsset: (target: { body: string, dimension: string, slotId: string, key: string, ref: string }) => capabilities.invokeSync('rack.setAsset', target, { source: 'ui', mode: 'commit' }),
    setMixerParam: (target: { key: string; value: number | string }, mode: InvokeMode) =>
      capabilities.invokeSync('rack.setMixerParam', target, { source: 'ui', mode }),
    /**
     * Set a Solo or Mute (a Channel's, or with no `dimension` the body's in the Main mix); `only` turns
     * every other one of its kind off too (⌘-click). One undo step.
     */
    setMixSwitch: (target: { kind: 'solo' | 'mute', body: 'world' | 'moon', dimension?: string, on: boolean, only?: boolean }) => capabilities.invokeSync('rack.setMixSwitch', target, { source: 'ui' }),
    /**
     * How play shows a sound module while an axis moves it: its Panel on or off, its screen or its mapping line.
     */
    setDevicePanel: (target: { body: string, dimension: string, slotId: string, on?: boolean, show?: 'screen' | 'mapping', scene?: boolean }) => capabilities.invokeSync('visual.setPanel', target, { source: 'ui' }),
    moveDevicePanel: (target: SlotTarget & { index: number }) => capabilities.invokeSync('visual.movePanel', target, { source: 'ui' }),
    addVisual: (target: { body: string; dimension: string; moduleId: string; index?: number; link?: string }) => capabilities.invokeSync('visual.add', target, { source: 'ui' }),
    removeVisual: (target: SlotTarget) => capabilities.invokeSync('visual.remove', target, { source: 'ui' }),
    moveVisual: (target: SlotTarget & { index: number }) => capabilities.invokeSync('visual.move', target, { source: 'ui' }),
    replaceVisual: (target: SlotTarget & { moduleId: string }) => capabilities.invokeSync('visual.replace', target, { source: 'ui' }),
    setVisual: (
      target: SlotTarget & { on?: boolean; params?: Record<string, number>; color?: string | null; input?: string | null; react?: number; stopped?: boolean },
      mode?: InvokeMode,
    ) => capabilities.invokeSync('visual.set', target, { source: 'ui', mode }),
    setAutoVisuals: (target: { body: string; dimension: string; auto: boolean }) => capabilities.invokeSync('visual.setAuto', target, { source: 'ui' }),
    setDockOpen: (dockOpen: boolean) => view.patch({ dockOpen: Boolean(dockOpen) }),
    setDockSize: (dockSize: number) => view.patch({ dockSize }),
    setDockTab: (dockTab: string) => view.patch({ dockTab }),
    setDimensionsView: (dimensionsView: 'body' | 'all' | 'overview' | 'moon' | 'star') => view.patch({ dimensionsView }),
    setWorldKind: (worldKind: 'audio' | 'notes' | null) => view.patch({ worldKind }),
    dispose: () => autosave.clearTimer(),
  };
}
