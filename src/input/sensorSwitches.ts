/**
 * @file src/input/sensorSwitches.ts
 * @description The device-sensor SWITCHES: one per deck per dimension, whether or not a room exists.
 * Same no-window-globals module-singleton pattern as the panel and deck bridges.
 *
 * ── Why the switch cannot live on the sensor controller ──
 *
 * There is ONE `SensorController` per client, because there is one phone in one hand. It follows
 * whichever deck the player is focused on. That is right for the DEVICE and wrong for the SWITCH:
 * every deck has its own switch, and a switch held by the one controller is a switch shared by every
 * deck — press X on deck II and X lit on deck I, III and IV as well, because there was only ever one
 * X to light. The LFO on/off never had this problem: it is a param of each voice's own, so each tile
 * asks its own. The sensor enable gets the same shape here, without needing a controller per voice.
 *
 * So the two are separated:
 *
 *  - the SWITCH is per deck: the deck's own `x-sensor-enable` parameter, per dimension, like the
 *    jam toggles and the Cosmic LFO's enables. So a room routes it, gates it and snapshots it the way
 *    it does every parameter, and a press the room refuses is the write gate refusing it. It survives
 *    a tile unmounting, answers for a deck nobody is looking at, and needs no controller to exist.
 *    The controller keeps no copy.
 *  - the DEVICE is this client's own, and only the controller can work it. It is asked to start or
 *    stop only for the deck this player is focused on, because that is the only deck it can reach.
 *
 * ── Who drives ──
 *
 * Whoever presses it ON drives it with their own device; in a room a peer's ON stands this device
 * down and leaves the switch lit. That single rule settles the switch and the driver together, so a
 * handover is press-off-press-on and two simultaneous presses cannot leave two phones on one axis.
 * With no room there is nobody else, so every lit switch is this client's.
 *
 * The DRIVER is the one thing the parameter cannot hold, and it stays here. A lease names whose
 * hand is on a control for as long as it is held, and a press lets go at once — but a sensor stays
 * with whoever switched it on for as long as it is on. So a press still arrives through this module
 * (`pressSensor`, `applyRemoteSensor`), which writes the switch AND settles who drives.
 *
 * ── Who is driving, on screen ──
 *
 * "On" alone is ambiguous with two people: it says the axis is live, not whose hand is on it. So
 * every switch also carries the id of the client whose press turned it on, and the toggle draws
 * that player's avatar. It comes free — a press already arrives stamped with its sender.
 *
 * Directions across this seam:
 *  - `pressSensor` (voice UI → store): a local press — write the switch, drive; a room publishes it
 *    as it publishes any parameter.
 *  - `applyRemoteSensor` (wire → store): a peer's press — write the switch, stand this device down.
 *  - `applySensorSnapshot` (wire → store): how things ARE, which never changes who drives.
 *
 * The store announces every change itself — to the deck's own toggles through `subscribeVoiceSensors`
 * and to the document as `sensorToggleChanged`, which is what the paired phone is mirrored from. The
 * controller announces nothing: a listener that re-reads on the event must find the switch already
 * written, and one announcer is the only way to guarantee that.
 */

import { voiceRegistry, PRIMARY_VOICE_ID } from '../voice/VoiceRegistry';
import { resolveScopedContext } from './source/ScopingResolver';
import { readSwitch, sensorEnableParam } from './enableParams';
import { isToggleOn } from '../audio/modules/toggleDriver';
import { getPriority } from '../config/Constants';
import { BUS_DIMENSION_IDS } from '../audio/mainBus';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the sensor controller and parameter manager are reached through untyped voice contexts
type Loose = any;
type AxisDrivers = Record<string, string | null>;

/** The axes carrying a device-sensor toggle. */
const AXES = Object.freeze(['x', 'y', 'z']);

/** The dimension key for a deck that has no active dimension (a single-dimension orbiter). */
const NO_DIMENSION = 'default';

/**
 * The decks a paired phone drives on its own, by the phone's own selection. The phone reaches them
 * without the focus: its frames are written to each of them directly. Owned here, not on the
 * controller, because "can this client reach that deck" is a question the switches answer.
 */
let externalTargets = new Set<string>();

/** Replace the set of decks the paired phone drives. Empty means it drives nothing. */
export function setExternalTargets(ids: string[]) {
  externalTargets = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : []);
}

/** The decks the paired phone drives, in the order it picked them. */
export function externalTargetIds() {
  return [...externalTargets];
}

/**
 * Can this client's own hardware reach `voiceId`? Its one controller follows the focused deck, and
 * its paired phone reaches whatever the phone selected.
 */
function reaches(voiceId: string) {
  if (externalTargets.has(voiceId)) return true;
  const focused = focusedVoiceId?.();
  return focused == null || focused === voiceId;
}

/** The document event a switch change is announced on. The paired phone mirrors from it. */
export const SENSOR_CHANGED_EVENT = 'sensorToggleChanged';

/**
 * `voiceId::dimensionId` → { x, y, z }: the client whose press turned that axis on, or null for one
 * nobody has claimed (always, outside a room). Survives its claimant leaving: the switch stays on
 * until somebody presses it. The on/off itself is the deck's parameter, never kept here.
 *
 * Per DIMENSION because everything else about an axis is: the sensor controller starts and stops
 * the device per dimension and re-reads the switches on every dimension change.
 */
const drivers = new Map<string, AxisDrivers>();
/** `voiceId::dimensionId` → Set(axis) — the axes THIS client claimed by pressing, in a room. */
const driven = new Map<string, Set<string>>();
/** runtime voiceId → Set(listener) — React toggles re-reading their own deck. */
const listeners = new Map<string, Set<() => void>>();

// ── Realm seams: how the store reaches the focused deck and this client's device ──────────────
// Defaults read the voice registry, which is what the solo app has. A room may override them (it
// builds the controller on demand for a player who never opened the Sensors panel).

/** This client's one sensor controller, attached by the controller itself when it is built. */
let attachedDevice: Loose = null;

/** Attach (or detach, with null) the controller that works this client's device. */
export function attachSensorDevice(controller: Loose) {
  attachedDevice = controller ?? null;
}

const REALM = Object.freeze({
  focusedVoice: () => voiceRegistry.activeId ?? null,
  dimensionOf: (voiceId: string) => resolveScopedContext({
    modeController: voiceRegistry.get(voiceId)?.worldMode ?? null,
  }).dimensionId ?? NO_DIMENSION,
  // Pressing a deck's toggle means driving that deck, so the press focuses it first — the pairing
  // button does the same thing for the same reason. There is one controller and it follows the
  // focused voice; without this a press on an unfocused tile lit a switch with nobody behind it.
  // Not when the deck is already in the selection: the multi-focus gang reaches it (gated by this
  // very switch), and a plain focus would collapse the selection the player built.
  focus: (voiceId: string) => {
    if (voiceRegistry.has(voiceId) && !voiceRegistry.isSelected(voiceId)) voiceRegistry.setActive(voiceId);
  },
  device: (): Loose => attachedDevice,
  params: (voiceId: string) => voiceRegistry.get(voiceId)?.parameterManager ?? null,
});

let focusedVoiceId = REALM.focusedVoice; // () => string|null — the deck this client's device reaches
let activeDimension = REALM.dimensionOf; // (voiceId) => string — which dimension that deck is playing
let focusVoice = REALM.focus; // (voiceId) => void — put this client's device ON that deck
let resolveDevice: (opts?: { create?: boolean }) => Loose = REALM.device; // ({ create }) => SensorController|null
let paramsOf = REALM.params; // (voiceId) => ParameterManager|null — where the deck's switch lives

// ── Wire seam: only a room has it. Null solo, which is what `isRoomActive` reads. ───────────────
let selfClientId: (() => string | null) | null = null; // () => string|null — who a press by THIS client is by

/** Is a room wired up? False solo: the switches still work, there is just nobody to tell. */
export function isRoomActive() {
  return selfClientId !== null;
}

/**
 * Room client → this seam. `selfId` (who this client is) is what makes it a room; passing nothing
 * (room over) drops it and restores the realm defaults. The switches are NOT cleared: they are this
 * client's decks' parameters, and whatever was lit for them is still lit once the room is gone.
 * There is no publisher and no ownership test here: a press is a parameter write, so the room
 * publishes it, and refuses it at its write gate, as it does every parameter.
 */
export function setRoomSensorPublishers({
  focusedVoice = null,
  device = null,
  selfId = null,
  dimensionOf = null,
  focus = null,
  params = null,
}: {
  focusedVoice?: (() => string | null) | null;
  device?: ((opts?: { create?: boolean }) => Loose) | null;
  selfId?: (() => string | null) | null;
  dimensionOf?: ((voiceId: string) => string) | null;
  focus?: ((voiceId: string) => void) | null;
  params?: ((voiceId: string) => Loose) | null;
} = {}) {
  selfClientId = typeof selfId === 'function' ? selfId : null;
  focusedVoiceId = typeof focusedVoice === 'function' ? focusedVoice : REALM.focusedVoice;
  resolveDevice = typeof device === 'function' ? device : REALM.device;
  activeDimension = typeof dimensionOf === 'function' ? dimensionOf : REALM.dimensionOf;
  focusVoice = typeof focus === 'function' ? focus : REALM.focus;
  paramsOf = typeof params === 'function' ? params : REALM.params;
  if (!selfClientId) driven.clear(); // solo, every lit switch is this client's — see isDrivenLocally
  // BOTH ways. A toggle mounted before the room existed may now be drawing a driver it did not
  // have; leaving one, the faces go. Nothing else would tell it.
  for (const voiceId of [...listeners.keys()]) notify(voiceId);
}

/** Subscribe a voice's UI to ITS OWN deck's switch. Returns an unsubscribe. */
export function subscribeVoiceSensors(voiceId: string, listener: () => void) {
  if (!voiceId || typeof listener !== 'function') return () => {};
  if (!listeners.has(voiceId)) listeners.set(voiceId, new Set());
  listeners.get(voiceId)!.add(listener);
  return () => {
    const set = listeners.get(voiceId);
    if (!set) return;
    set.delete(listener);
    // Every card deal mints a fresh voice id, so an empty set left behind is a slow leak.
    if (set.size === 0) listeners.delete(voiceId);
  };
}

function notify(voiceId: string) {
  const set = listeners.get(voiceId);
  if (!set) return;
  for (const listener of set) {
    try {
      listener();
    } catch (error) {
      console.warn('[sensorSwitches] sensor listener failed', error);
    }
  }
}

/**
 * Tell everyone a switch moved: the deck's own toggles, and the document — which is where the
 * paired phone's mirror and the single-orbiter chrome listen. Fired AFTER the write, always.
 */
function announce(voiceId: string, dimensionId: string | null, axis: string, on: boolean, source: object | string) {
  notify(voiceId);
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent(SENSOR_CHANGED_EVENT, {
    detail: {
      axis,
      key: `s${axis.toUpperCase()}`,
      value: on === true,
      source,
      dimension: dimensionId,
      voiceId,
    },
  }));
}

/** The voice a caller with no voice of its own means: the focused one, else the single orbiter. */
export function defaultSensorVoiceId() {
  return focusedVoiceId?.() ?? PRIMARY_VOICE_ID;
}

/** The switch key: a deck ON a dimension — the one it is playing unless the caller names another. */
function deckKey(voiceId: string, dimensionId: string | null = null) {
  return `${voiceId}::${dimensionId ?? activeDimension?.(voiceId) ?? NO_DIMENSION}`;
}

/** The dimension a parameter read or write names: null (the active one) for a deck with none. */
const paramDimension = (dimensionId: string | null) => (dimensionId && dimensionId !== NO_DIMENSION ? dimensionId : null);

/**
 * Is the switch on, on that dimension? `dims` is the switch's dimension list (null for a single
 * parameter, which answers for every dimension); a dimension this deck does not have is off.
 */
function switchOn(pm: Loose, name: string, dims: string[] | null, dimensionId: string | null) {
  // A single (not per-dimension) switch is the World's: a Moon or Star has none on that deck.
  if (!dims && isBusDimension(dimensionId)) return false;
  return readSwitch(pm, name, paramDimension(dimensionId), dims) === true;
}

/** A Moon or Star dimension (`moon:II`), as opposed to the World's. */
const isBusDimension = (dimensionId: string | null) => BUS_DIMENSION_IDS.includes(dimensionId!);

/** Is the deck's switch on, on that dimension (the one it is playing when none is named)? */
function readOn(voiceId: string, dimensionId: string | null, axis: string) {
  const pm = voiceId ? paramsOf?.(voiceId) : null;
  if (!pm) return false;
  const name = sensorEnableParam(axis);
  return switchOn(pm, name, pm.getDimensionIds?.(name) ?? null, dimensionId);
}

/** What a press on this client writes the switch with. */
const PRESS_SOURCE = Object.freeze({ kind: 'sensor-press' });
/** What a peer's press or a snapshot writes it with — only ever under the room's remote latch. */
const REMOTE_SOURCE = Object.freeze({ kind: 'sensor-remote' });
/** A press weighs what the jam toggle's press does. Remote writes take the top priority, as the
 *  room's own writes do, so a local write in the same instant cannot bounce a peer's press. */
const PRESS_PRIORITY = getPriority('webaudio-knob');
const REMOTE_PRIORITY = 0;

/**
 * Write the deck's switch on a dimension. False when there is no switch to write, or the write was
 * refused — by the write gate (in a room: this deck is not yours to press), or by a peer's write in
 * the same instant.
 */
function writeOn(voiceId: string, dimensionId: string | null, axis: string, on: boolean, source: object | string) {
  const pm = voiceId ? paramsOf?.(voiceId) : null;
  const name = sensorEnableParam(axis);
  if (pm?.getRawValue?.(name) == null) return false; // no switch registered on this deck
  const dims = pm.getDimensionIds(name);
  if (!dims && isBusDimension(dimensionId)) return false; // a single switch is the World's alone
  const dim = dims ? paramDimension(dimensionId) : null;
  const press = source === PRESS_SOURCE;
  // A press notifies even when unchanged: ON over a lit switch is still a claim, and the room must
  // hear it to hand the axis over. A peer's write or a snapshot never does — that would stamp every
  // unchanged dimension as just written and refuse a real press in the next instant.
  const options = press ? { updateIntent: 'commit', notifyIfUnchanged: true } : { updateIntent: 'commit' };
  const priority = press ? PRESS_PRIORITY : REMOTE_PRIORITY;
  // The manager says whether it took the write: the value alone cannot tell a refused press ON from
  // an accepted one over a switch that was already lit.
  const accepted = dim
    ? pm.setDimensionValue(name, dim, on === true ? 1 : 0, source, priority, options)
    : pm.setRawValue(name, on === true ? 1 : 0, source, priority, options);
  return accepted === true && switchOn(pm, name, dims, dimensionId) === (on === true);
}

/** Is `axis` switched on for `voiceId` on the dimension it is playing? The lamp every tile reads. */
export function isSensorEnabled(voiceId: string, axis: string) {
  return isSensorEnabledOn(voiceId, null, axis);
}

/** Is `axis` switched on for `voiceId` on `dimensionId` specifically? For routing and snapshots. */
export function isSensorEnabledOn(voiceId: string, dimensionId: string | null | undefined, axis: string) {
  if (!AXES.includes(axis)) return false;
  return readOn(voiceId, dimensionId ?? activeDimension?.(voiceId) ?? NO_DIMENSION, axis);
}

/**
 * Every dimension of `voiceId` whose `axis` switch is on. What the controller routes an axis to:
 * an axis drives exactly the dimensions that switched it on, not the one you happen to be on.
 */
export function enabledDimensions(voiceId: string, axis: string) {
  if (!voiceId || !AXES.includes(axis)) return [];
  const pm = paramsOf?.(voiceId);
  if (!pm) return [];
  const name = sensorEnableParam(axis);
  const dims = pm.getDimensionIds?.(name) ?? null;
  if (!dims) {
    const playing = activeDimension?.(voiceId) ?? NO_DIMENSION;
    return switchOn(pm, name, null, playing) ? [playing] : [];
  }
  return dims.filter((dimensionId: string | null) => switchOn(pm, name, dims, dimensionId));
}

/**
 * Every dimension of `voiceId` on which THIS client's device is the one driving `axis` — what the
 * controller routes a sample to. A lit switch a peer claimed is theirs to feed, not ours: routing
 * from the lamp alone kept this phone writing an axis the badge said belonged to somebody else.
 * Solo there is nobody else, so this is every lit switch. Nothing while the deck is not focused.
 */
export function drivenDimensions(voiceId: string, axis: string) {
  if (!voiceId || !AXES.includes(axis) || !reaches(voiceId)) return [];
  if (!selfClientId) return enabledDimensions(voiceId, axis);
  const out = [];
  const prefix = `${voiceId}::`;
  for (const [key, axes] of driven) {
    if (!key.startsWith(prefix) || !axes.has(axis)) continue;
    const dimensionId = key.slice(prefix.length);
    // A claim on a switch that has since gone off (reset, a snapshot) drives nothing.
    if (readOn(voiceId, dimensionId, axis)) out.push(dimensionId);
  }
  return out;
}

/** Is this client's device driving anything at all on `voiceId`? The device's reason to run. */
export function anySensorDriven(voiceId: string) {
  return AXES.some((axis) => drivenDimensions(voiceId, axis).length > 0);
}

/**
 * The client driving `axis` on `voiceId`, on the dimension it is playing or on `dimensionId` (a Moon
 * or Star one the player picked), or null when it is off (or was switched on by somebody the room
 * can no longer name). What the toggle draws an avatar for. Always null solo.
 */
export function sensorDriver(voiceId: string, axis: string, dimensionId: string | null = null) {
  if (!AXES.includes(axis) || !isSensorEnabledOn(voiceId, dimensionId, axis)) return null;
  return drivers.get(deckKey(voiceId, dimensionId))?.[axis] ?? null;
}

/**
 * Who drives each lit axis of the deck — for the snapshot, so a late joiner sees the same faces. The
 * dimension it is playing under the axis keys (`x: { by }`), a Moon's or Star's under its own id
 * (`moon:II: { x: { by } }`). The on/off rides the snapshot's parameters; only the names are here.
 * Null when nobody drives anything: absent means "nothing to say".
 */
export function voiceSensorSnapshot(voiceId: string) {
  const out: Record<string, unknown> = {};
  for (const axis of AXES) {
    const by = sensorDriver(voiceId, axis);
    if (by) out[axis] = { by };
  }
  // The Moon's and the Star's, under their own dimension (`moon:II: { x: { by } }`): they are not the
  // dimension the deck is playing, and an older peer reads only the axis keys above.
  // From the claims there are, not every body × axis: almost always none.
  const prefix = `${voiceId}::`;
  for (const key of drivers.keys()) {
    const dimensionId = key.slice(prefix.length);
    if (!key.startsWith(prefix) || !isBusDimension(dimensionId)) continue;
    const faces: Record<string, { by: string }> = {};
    for (const axis of AXES) {
      const by = sensorDriver(voiceId, axis, dimensionId);
      if (by) faces[axis] = { by };
    }
    if (Object.keys(faces).length) out[dimensionId] = faces;
  }
  return Object.keys(out).length ? out : null;
}

function setDriver(voiceId: string, dimensionId: string | null, axis: string, by: string | null) {
  const key = deckKey(voiceId, dimensionId);
  const state = drivers.get(key) ?? { x: null, y: null, z: null };
  state[axis] = by ?? null;
  drivers.set(key, state);
}

/**
 * Is this client driving `axis` on `voiceId` with its own device?
 *
 * Focus is part of the answer, not a separate check: there is one controller and it follows the
 * focused voice, so the moment you look at another deck your device is no longer on this one. A
 * claim that outlived its focus would keep this client's face on a switch nothing was driving, and
 * would make the snapshot skip that axis for good.
 *
 * Solo there is nobody else to have claimed it: every lit switch on the focused deck is this
 * client's to drive, so no separate claim is kept.
 */
export function isDrivenLocally(voiceId: string, axis: string) {
  return isDrivenLocallyOn(voiceId, null, axis);
}

/** `isDrivenLocally` on a named dimension (the one the deck is playing when none is). */
function isDrivenLocallyOn(voiceId: string, dimensionId: string | null, axis: string) {
  if (!reaches(voiceId)) return false;
  const dim = dimensionId ?? activeDimension?.(voiceId) ?? NO_DIMENSION;
  if (!readOn(voiceId, dim, axis)) return false;
  if (!selfClientId) return true;
  return driven.get(deckKey(voiceId, dim))?.has(axis) === true;
}

function setDriven(voiceId: string, dimensionId: string | null, axis: string, on: boolean) {
  const key = deckKey(voiceId, dimensionId);
  if (on) {
    if (!driven.has(key)) driven.set(key, new Set());
    driven.get(key)!.add(axis);
  } else {
    driven.get(key)?.delete(axis);
  }
}

/**
 * Ask this client's own device to start or stop on an axis — only ever for the deck it is focused
 * on, because a single controller follows the focused voice and cannot reach any other deck.
 *
 * `create` is false for a stand-down: a client that never opened the Sensors panel has no
 * controller and therefore nothing running, and building one to switch off something that was
 * never on would be work for nothing.
 */
function driveLocalDevice(voiceId: string, axis: string, on: boolean) {
  const focused = focusedVoiceId?.();
  if (focused != null && focused !== voiceId) return false;
  const device = resolveDevice?.({ create: on === true }) ?? null;
  if (!device) return false;
  // A no-op write is not free: the controller re-derives its listeners on every write. Only ever
  // say something when the device disagrees — or, switching off, when it is still listening with
  // nothing left to drive: its axis flag describes the dimension the World is on, so an axis kept
  // alive by a Moon or Star switch reads off already when that switch goes off too.
  if (device.isAxisEnabled?.(axis) === (on === true)) return on === true;
  // The controller's own listener lifecycle does the real work; switching on can still ask for the
  // motion permission — the player pressed it, so that prompt is theirs.
  device.setAxisActive?.(axis, on === true);
  return true;
}

/**
 * Make the device listen exactly while something of this client's is driven on the deck it is on —
 * on ANY dimension. Its per-axis flag describes only the dimension the World is playing, so a Moon
 * or Star switch (`moon:II`) can be driven while that flag reads off; the flag alone would leave the
 * listeners off under a lit Moon switch, or on after the last claim went. Called after every change
 * of a switch or a claim. Never builds a controller. Only a resume (`start`) starts it: a press has
 * already started it through its axis, and asking twice would ask for the motion permission twice.
 */
function settleListening(voiceId: string, { start = false }: { start?: boolean } = {}) {
  const focused = focusedVoiceId?.();
  if (focused != null && focused !== voiceId) return;
  const device = resolveDevice?.({ create: false }) ?? null;
  if (!device || typeof device.hasAnySensorAxisActive !== 'function') return;
  const wanted = device.hasAnySensorAxisActive();
  if (wanted && start && device.isSensorActive === false) device.activateSensors?.();
  else if (!wanted && device.isSensorActive === true) device.stopListening?.();
}

/**
 * Voice UI → store: this player pressed the switch on `voiceId`, on the dimension it is playing, or
 * on `dimensionId` when the press names one (the paired phone on a Moon or Star dimension).
 *
 * Returns false when the switch refuses the write — in a room, the write gate saying this deck is
 * not theirs to press — so the caller can leave the switch where it was rather than showing a
 * press that did not happen.
 */
export function pressSensor(voiceId: string, axis: string, on: boolean, { source = 'local', dimensionId = null }: { source?: string; dimensionId?: string | null; } = {}) {
  if (!voiceId || !AXES.includes(axis)) return false;
  const playing = dimensionId ?? activeDimension?.(voiceId) ?? NO_DIMENSION;
  // The switch is written BEFORE the device is worked: the device decides whether to keep listening
  // by asking whether anything on its deck is still driven, so it has to find this one already off.
  // In a room this write is also the publish: the room hears the parameter, stamped with who sent it.
  if (!writeOn(voiceId, playing, axis, on, PRESS_SOURCE)) {
    notify(voiceId); // correct the optimistic React toggle
    return false;
  }
  // Pressing a deck's sensor toggle means driving THAT deck, so put the device on it — unless
  // something of this client's already reaches it: the paired phone, by the phone's own selection,
  // never moves the screen's focus.
  if (on === true && !reaches(voiceId)) focusVoice?.(voiceId);
  // Driving now: this client's device took the axis, or its paired phone reaches the deck and will
  // feed it directly. Either way the claim is this client's.
  const deviceTook = on === true && driveLocalDevice(voiceId, axis, true);
  if (!deviceTook) driveLocalDevice(voiceId, axis, false);
  const drivingNow = deviceTook || (on === true && externalTargets.has(voiceId));
  setDriven(voiceId, playing, axis, drivingNow);
  // Name the driver ONLY when this device really took the axis. The badge is documented as "whose
  // device is on this axis"; naming yourself over an axis nothing is driving makes it say something
  // untrue, and there is no way to tell from the outside.
  setDriver(voiceId, playing, axis, drivingNow ? selfClientId?.() ?? null : null);
  settleListening(voiceId);
  announce(voiceId, playing, axis, on === true, source);
  return true;
}

/**
 * Wire → store: a peer pressed the switch, on `dimensionId` (the one the deck is playing when none
 * is named — an older peer's press names none). The lamp follows them, and because they just claimed
 * the axis with their own device, this one comes off it. The caller holds the room's remote latch,
 * which is what lets this write through the gate; a deck with no switch yet (still booting) drops it.
 */
export function applyRemoteSensor(voiceId: string, axis: string, on: boolean, byClientId: string | null = null, dimensionId: string | null = null) {
  if (!voiceId || !AXES.includes(axis)) return;
  const playing = dimensionId ?? activeDimension?.(voiceId) ?? NO_DIMENSION;
  const wasMine = isDrivenLocallyOn(voiceId, playing, axis);
  if (!writeOn(voiceId, playing, axis, on, REMOTE_SOURCE)) return;
  setDriver(voiceId, playing, axis, on === true ? byClientId : null);
  // Off, or somebody else's on — either way this device is no longer the one on this axis.
  if (wasMine) driveLocalDevice(voiceId, axis, false);
  setDriven(voiceId, playing, axis, false);
  // After the claim is gone: the device must find nothing of this axis left to drive.
  if (wasMine) settleListening(voiceId);
  // `room`, not `remote`: the paired phone's mirror drops `remote` (its own presses coming back) and
  // must still hear a peer's, or its lamp stays where the peer left it.
  announce(voiceId, playing, axis, on === true, 'room');
}

/**
 * Wire → store: a deck's settled switches, from a `player:state` snapshot. `dims` is the snapshot's
 * parameters as `[dimensionId|null, values]` pairs (null: the dimension the deck is playing);
 * `sensors` names who drives each lit axis: on the dimension it is playing under the axis keys, on a
 * Moon's or Star's under that dimension's id (see `voiceSensorSnapshot`). An older peer's snapshot
 * carries its on/off in `sensors` instead, and that is deliberately NOT read: that peer never sees a
 * newer build's press, so its picture would switch the press back off.
 *
 * A snapshot describes how things ARE; a press is somebody claiming an axis. Only the second may
 * change hands — every co-owner of a deck publishes a snapshot built from its own view, so one that
 * merely missed a press would otherwise take this player's phone off an axis nobody released.
 * The caller holds the room's remote latch.
 */
export function applySensorSnapshot(voiceId: string, { dims = [], sensors = null }: { dims?: Loose[]; sensors?: Loose } = {}) {
  if (!voiceId) return;
  const playing = activeDimension?.(voiceId) ?? NO_DIMENSION;
  let changed = false;
  for (const axis of AXES) {
    const name = sensorEnableParam(axis);
    const entry = sensors && typeof sensors === 'object' ? sensors[axis] : null;
    /** The face for a dimension: the playing one's under the axis, a Moon's or Star's under its id. */
    const faceOn = (dimensionId: string | null) => (dimensionId === playing ? entry : sensors?.[dimensionId!]?.[axis] ?? null);
    const wants = new Map();
    for (const [dimensionId, values] of dims) {
      const v = Number(values?.[name]);
      if (Number.isFinite(v)) wants.set(dimensionId ?? playing, isToggleOn(v));
    }
    for (const [dimensionId, want] of wants) {
      if (isDrivenLocallyOn(voiceId, dimensionId, axis)) continue;
      if (!writeOn(voiceId, dimensionId, axis, want, REMOTE_SOURCE)) continue;
      // The snapshot names the driver too, so a late joiner sees the same face as everybody else —
      // for the dimension it describes; another dimension's face is only ever cleared.
      if (!want) setDriver(voiceId, dimensionId, axis, null);
      else if (dimensionId === playing || isBusDimension(dimensionId)) setDriver(voiceId, dimensionId, axis, faceOn(dimensionId)?.by ?? null);
      changed = true;
    }
  }
  if (changed) notify(voiceId);
}

/**
 * Drop a deck's switches when its voice goes.
 *
 * Deliberately does NOT try to stop the device: by the time this runs the voice is already out of
 * the registry and the focus has moved, so there is no deck for the controller to be stopped ON.
 * The controller re-reads the newly focused voice's own switches on that focus change.
 */
export function forgetVoiceSensorState(voiceId: string) {
  // Every dimension of that deck, not just the one it was last on.
  for (const key of [...drivers.keys()]) {
    if (key.startsWith(`${voiceId}::`)) drivers.delete(key);
  }
  for (const key of [...driven.keys()]) {
    if (key.startsWith(`${voiceId}::`)) driven.delete(key);
  }
  notify(voiceId);
  listeners.delete(voiceId); // after the notify, so the toggle hears its deck go
}

// Voices come and go with every card deal. Forget the switches of a voice that was registered and
// no longer is — only one that WAS registered, so a switch written for a deck the wire announced
// before the registry dealt it is not thrown away by an unrelated deal.
const seenRegistered = new Set<string>();
voiceRegistry.onVoicesChange?.(() => {
  const present = new Set(voiceRegistry.all().map((voice) => voice.id));
  for (const voiceId of seenRegistered) {
    if (!present.has(voiceId)) {
      seenRegistered.delete(voiceId);
      forgetVoiceSensorState(voiceId);
    }
  }
  for (const voiceId of present) seenRegistered.add(voiceId);
});

/**
 * Make this client's device agree with the switch for the deck it is on, on the dimension it is NOW
 * on. Called whenever the DIMENSION moves or the FOCUS moves — the two events on which "which axes
 * is my device feeding" has a new answer.
 *
 * Both are needed, and focus is the one that bites hardest: the device only ever ran for the deck it
 * was on, so refocusing a deck whose X is lit must start it, and leaving one must stop it. In a room
 * a peer switching an axis off on a deck you are not looking at cannot reach your controller either;
 * this is where that catches up.
 *
 * It converges BOTH ways. Starting here cannot surprise anyone with a permission prompt, because it
 * only ever resumes an axis this client already claimed by pressing.
 */
export function syncDeviceToSwitch(voiceId: string | null) {
  if (!voiceId || focusedVoiceId?.() !== voiceId) return;
  for (const axis of AXES) {
    driveLocalDevice(voiceId, axis, isSensorEnabled(voiceId, axis) && isDrivenLocally(voiceId, axis));
  }
  // The flags follow the World's dimension; a Moon or Star switch this client drives keeps it listening.
  settleListening(voiceId, { start: true });
  notify(voiceId);
}

/** Test seam: forget everything, as if nothing had ever been pressed and no room had ever run. */
export function resetSensorBridge() {
  drivers.clear();
  driven.clear();
  listeners.clear();
  seenRegistered.clear();
  externalTargets = new Set();
  attachedDevice = null;
  setRoomSensorPublishers();
}
