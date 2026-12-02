/**
 * @file src/room/roomPanelBridge.ts
 * @description The narrow seam between the two owners of a synced per-deck VIEW state: each voice's
 * React UI (owns the state — the interaction panel, the Info-panel open/close, the waveform panel's
 * selected loop subdivision, the gain rail's IN|OUT monitoring selection) and the room client (owns
 * the wire — it publishes and applies the mirror). No-window-globals module singleton, the same pattern the room store / deck bridge use.
 *
 * "See the same" includes per-deck UI state: when a holder switches a deck to (say) the
 * waveform panel, everyone — players AND spectators — sees that deck in that panel. So the PUBLISH
 * of a local change is owner-gated (done in the room client), but the APPLY is not — every client
 * mirrors it. The same holds for the Info panel's open/close.
 *
 * Directions across this seam:
 *  - `notifyLocalPanel` / `notifyLocalInfo` (voice UI → wire): a local panel/info change — publish it.
 *  - `applyRemotePanel` / `applyRemoteInfo` (wire → voice UI): a remote change — mirror it locally.
 *
 * Echo guard: `applyRemote*` records the applied value BEFORE driving the UI, so the UI's own
 * change notification (which fires synchronously from the apply) dedups against it in `notifyLocal*`
 * instead of bouncing back onto the wire.
 *
 * The four mirrors read as one pattern written four times — a full consolidation was built and
 * MEASURED (2026-08) and does not pay: the shared skeleton is ~50 code lines while the machinery
 * to declare the real per-mirror differences costs ~80. Each body mostly IS its difference —
 * pending maps vs the last-value map answering late mounts, per-DIRECTION validation (the panel
 * notify publishes unvalidated; only its apply validates), asymmetric snapshot fallbacks, and the
 * gain switch's refusable boolean publish. Fold them only when a FIFTH mirror appears; that flips
 * the economics.
 *
 * The fifth did appear, and it is built so there is never a sixth: one KEYED view mirror,
 * `<kind>` or `<kind>:<detail>` → a string value, carried on one address and one snapshot field. The
 * notes panel's tab and a step sequencer's Notes/Patterns mode both ride it. Each kind's state lives
 * in its own module-level store, which registers how a remote value reaches it (`registerViewMirror`)
 * — so a value lands whether or not anything is mounted, and a late joiner's panel opens on it.
 * The four above stay as they are: folding them buys nothing their tests do not already hold.
 */

// runtime voiceId → { activate(panelId), setInfoMode(mode|null) } — registered by each voice's UI.
const surfaces = new Map<string, { activate: ((panelId: string) => void) | null; setInfoMode: ((mode: string | null) => void) | null }>();
// runtime voiceId → setLoopSize(beats|null). Its OWN map, not a field on `surfaces`: the waveform
// panel mounts and unmounts independently of the tile that owns the panel surface, so one
// registration must never clobber the other.
/** Which gain stage a deck's gain control shows. */
export type GainChannel = 'input' | 'output';

/** How one kind of shared view value lands on screen, and forgets a voice. */
type ViewMirror = { apply: (voiceId: string, key: string, value: string) => boolean; forget: ((voiceId: string) => void) | null };

/** Values this client sent and waits to hear back; the remote value held meanwhile. */
type PendingView = { sent: string[]; held: string | null; timer: ReturnType<typeof setTimeout> | null };

const loopSizeSurfaces = new Map<string, (beats: number | null) => void>();
// runtime voiceId → setGainChannel('input'|'output'). Its own map for the same reason: the gain rail
// mounts and unmounts independently of the tile that owns the panel surface.
const gainChannelSurfaces = new Map<string, (channel: GainChannel) => void>();
// The keyed view mirror. runtime voiceId → Map<key, value>: the last value applied or
// published per key, which the echo guard, the snapshot and a late-registering store all read.
const lastView = new Map<string, Map<string, string>>();
// kind → { apply(voiceId, key, value) → boolean (false: not a value it knows), forget(voiceId) }:
// how a remote value reaches the store that owns that kind, and how that store drops a voice.
const viewAppliers = new Map<string, ViewMirror>();
// `${voiceId}\n${key}` → { sent, held, timer }: local changes sent and not yet heard back from the
// relay (`sent`, one entry per send, in order), and the latest peer value that arrived meanwhile
// (`held`). While any is out, a peer's value is held, not applied: the relay ordered it BEFORE ours,
// so once our last echo returns ours is the value both clients end on and `held` is dropped. If an
// echo never comes (the relay refused it), the held value applies when the wait runs out.
const pendingView = new Map<string, PendingView>();
// `${voiceId}\n${key}` → values whose wait ran out while still unheard. If one's echo comes after
// all, the relay put it after the peer value that landed meanwhile, so it lands then.
const lateView = new Map<string, string[]>();
// How long a sent value may wait for its echo before a peer's value is taken again — a lost echo
// (a dropped socket) must not leave the key deaf for good.
const VIEW_ECHO_MS = 4000;
const viewKindOf = (key: string) => key.split(':', 1)[0];
// Room-client publishers (set only in room mode; null otherwise → local changes publish nothing).
let publishPanel: ((voiceId: string, panelId: string | null) => void) | null = null; // (voiceId, panelId) => void
let publishInfo: ((voiceId: string, mode: string | null) => void) | null = null; // (voiceId, mode|null) => void
let publishLoopSize: ((voiceId: string, beats: number | null) => void) | null = null; // (voiceId, beats|null) => void
let publishGainChannel: ((voiceId: string, channel: GainChannel) => boolean) | null = null; // (voiceId, 'input'|'output') => boolean
let publishView: ((voiceId: string, key: string, value: string) => 'sent' | 'later' | 'refused') | null = null; // (voiceId, key, value) => 'sent' | 'later' (rides the next snapshot) | 'refused' 
// Last value applied/published per voice — dedups an apply's synchronous echo + a no-op repeat.
const lastPanel = new Map<string, string | null>();
const lastInfo = new Map<string, string | null>();
// The selected loop subdivision per voice (beats, or null for "no preset describes this loop").
// Deliberately held HERE rather than only in the panel's React state: the value must outlive the
// waveform panel's mount, so a remote pick that arrives while the panel is closed is still the
// selection the panel shows when it opens, and a snapshot can answer for a deck nobody is looking at.
const lastLoopSize = new Map<string, number | null>();
// Which gain stage each voice's rail is pointed at. Held here for the same reason as the loop size:
// the value must outlive the rail's mount so a remote flip that arrives early is still what the rail
// shows when it appears, and a snapshot can answer for a deck nobody is looking at.
const lastGainChannel = new Map<string, GainChannel>();
// Remote values that arrived BEFORE the voice's UI registered its surface (a late-join snapshot
// applies while the tile is still mounting) — drained onto the surface when it registers.
const pendingPanel = new Map<string, string>();
const pendingInfo = new Map<string, string | null>();
// True while a REMOTE panel mirror is being driven into the UI. The mirror shares WHERE a deck
// is, never the acquisition process behind getting there: panels whose entry starts a device
// acquisition (sensor permission prompt, phone-pairing dialog, MIDI access request) consult this
// to show the panel without prompting — on this device those flows open only from a local gesture.
let applyingRemotePanel = false;

/** Is the current panel activation a remote mirror apply (vs a local gesture)? */
export function isApplyingRemotePanelMirror() {
  return applyingRemotePanel;
}

/**
 * Voice UI → wire: register how a remote change reaches this voice, seeding its current values.
 */
export function registerVoicePanelSurface(voiceId: string, { activate = null, setInfoMode = null, panelId = null, infoMode = null }: {
  activate?: ((panelId: string) => void) | null;
  setInfoMode?: ((mode: string | null) => void) | null;
  panelId?: string | null;
  infoMode?: string | null;
} = {}) {
  if (!voiceId) return;
  surfaces.set(voiceId, {
    activate: typeof activate === 'function' ? activate : null,
    setInfoMode: typeof setInfoMode === 'function' ? setInfoMode : null,
  });
  lastPanel.set(voiceId, panelId);
  lastInfo.set(voiceId, infoMode);
  // A remote mirror that arrived before this surface existed applies NOW (late-join snapshot).
  if (pendingPanel.has(voiceId)) {
    const pending = pendingPanel.get(voiceId);
    pendingPanel.delete(voiceId);
    applyRemotePanel(voiceId, pending);
  }
  if (pendingInfo.has(voiceId)) {
    const pending = pendingInfo.get(voiceId);
    pendingInfo.delete(voiceId);
    applyRemoteInfo(voiceId, pending);
  }
}

/** Voice UI → wire: forget a voice (its UI unmounted). */
export function unregisterVoicePanelSurface(voiceId: string) {
  surfaces.delete(voiceId);
  lastPanel.delete(voiceId);
  lastInfo.delete(voiceId);
  pendingPanel.delete(voiceId);
  pendingInfo.delete(voiceId);
  // NOT lastLoopSize — that outlives the panel on purpose (see the map's comment); the voice's own
  // teardown drops it via `forgetVoiceViewState`.
}

/**
 * Waveform panel → wire: register how a remote loop-subdivision pick reaches this voice's panel.
 * Returns nothing; call `unregisterVoiceLoopSizeSurface` on unmount.
 */
export function registerVoiceLoopSizeSurface(voiceId: string, setLoopSize: (beats: number | null) => void) {
  if (!voiceId || typeof setLoopSize !== 'function') return;
  loopSizeSurfaces.set(voiceId, setLoopSize);
}

/** Waveform panel → wire: the panel unmounted (the remembered selection stays — see `lastLoopSize`). */
export function unregisterVoiceLoopSizeSurface(voiceId: string) {
  loopSizeSurfaces.delete(voiceId);
}

/**
 * Drop a voice's remembered view state — the VALUES only, never the surface registration.
 *
 * The room client calls this as it detaches a voice, which includes its own `dispose()`: leaving a
 * room, a failed handshake, a dropped connection. The tiles stay MOUNTED through all of those, and a
 * surface is registered by a React effect keyed on the voice id — so deleting the registration here
 * would never be undone, and joining a second room in the same page session would leave the waveform
 * panel and the gain rail silently deaf to every remote mirror. Unregistering belongs to the React
 * unmount, exactly as the panel surface already does it.
 */
export function forgetVoiceViewState(voiceId: string) {
  lastLoopSize.delete(voiceId);
  lastGainChannel.delete(voiceId);
  lastView.delete(voiceId);
  for (const [id, pending] of pendingView) {
    if (!id.startsWith(`${voiceId}\n`)) continue;
    clearTimeout(pending.timer as ReturnType<typeof setTimeout>);
    pendingView.delete(id);
  }
  for (const id of lateView.keys()) if (id.startsWith(`${voiceId}\n`)) lateView.delete(id);
  for (const mirror of viewAppliers.values()) mirror.forget?.(voiceId);
}

/**
 * A store → wire: register how a remote value of `kind` reaches the store that owns it, and how that
 * store forgets a voice. Values the room already sent for that kind (a snapshot that outran the
 * store's module) are applied now.
 * @param apply false: not a value it knows
 * @returns unregister
 */
export function registerViewMirror(kind: string, apply: (voiceId: string, key: string, value: string) => boolean, forget?: (voiceId: string) => void): () => void {
  if (!kind || typeof apply !== 'function') return () => {};
  const mirror: ViewMirror = { apply, forget: typeof forget === 'function' ? forget : null };
  viewAppliers.set(kind, mirror);
  for (const [voiceId, values] of lastView) {
    for (const [key, value] of values) {
      if (viewKindOf(key) === kind && apply(voiceId, key, value) === false) values.delete(key);
    }
  }
  return () => {
    if (viewAppliers.get(kind) === mirror) viewAppliers.delete(kind);
  };
}

const viewValuesOf = (voiceId: string) => {
  let values = lastView.get(voiceId);
  if (!values) lastView.set(voiceId, (values = new Map<string, string>()));
  return values;
};

/** Record a value and hand it to its store. A value the store refuses is not kept, so no snapshot repeats it. */
function landView(voiceId: string, key: string, value: string) {
  const values = viewValuesOf(voiceId);
  const was = values.get(key);
  values.set(key, value); // record BEFORE the store changes, so its notify dedups instead of echoing
  const mirror = viewAppliers.get(viewKindOf(key));
  if (mirror && mirror.apply(voiceId, key, value) === false) {
    if (was === undefined) values.delete(key);
    else values.set(key, was);
  }
}

/**
 * Store → wire: a local view change. Returns whether the store may SHOW it: true outside a room (the
 * store is its own owner), for the value the room already shows, and when the room took it or will
 * carry it in the next snapshot; false when the room refused it — this deck is not yours to switch,
 * and a private switch would only show something nobody else sees until the holder's snapshot snaps
 * it back.
 */
export function notifyLocalView(voiceId: string, key: string, value: string) {
  if (!voiceId || !publishView || typeof key !== 'string' || typeof value !== 'string') return true;
  const values = viewValuesOf(voiceId);
  if (values.get(key) === value) return true;
  const sent = publishView(voiceId, key, value);
  if (sent === 'refused') return false;
  values.set(key, value);
  if (sent === 'sent') {
    const id = `${voiceId}\n${key}`;
    const pending: PendingView = pendingView.get(id) ?? { sent: [], held: null, timer: null };
    pending.sent.push(value);
    clearTimeout(pending.timer as ReturnType<typeof setTimeout>);
    pending.timer = setTimeout(() => {
      pendingView.delete(id);
      lateView.set(id, [...(lateView.get(id) ?? []), ...pending.sent]);
      if (pending.held !== null) landView(voiceId, key, pending.held);
    }, VIEW_ECHO_MS);
    pendingView.set(id, pending);
  }
  return true;
}

/** Wire → store: our own write came back from the relay — it now has its place in the room's order. */
export function confirmLocalView(voiceId: string, key: string, value: string) {
  const id = `${voiceId}\n${key}`;
  const late = lateView.get(id);
  if (late?.includes(value)) {
    // A slow echo: everything a peer said before it is behind it now, so ours is the latest word.
    const rest = late.slice(late.indexOf(value) + 1);
    if (rest.length) lateView.set(id, rest);
    else lateView.delete(id);
    landView(voiceId, key, value);
    return;
  }
  const pending = pendingView.get(id);
  if (!pending) return;
  const at = pending.sent.indexOf(value);
  if (at >= 0) pending.sent.splice(at, 1);
  if (pending.sent.length) return;
  // Our last send is the latest word: whatever a peer said while it was out came before it.
  clearTimeout(pending.timer as ReturnType<typeof setTimeout>);
  pendingView.delete(id);
}

/**
 * Wire → store: a peer's view change (or a snapshot's). Held while our own change to the same key is
 * still on its way (see `pendingView`), applied otherwise.
 */
export function applyRemoteView(voiceId: string, key: string, value: string) {
  if (!voiceId || typeof key !== 'string' || !key || typeof value !== 'string') return;
  const pending = pendingView.get(`${voiceId}\n${key}`);
  if (pending) {
    pending.held = value;
    return;
  }
  landView(voiceId, key, value);
}

/** The voice's keyed view values for a `player:state` snapshot, or null when it has none. */
export function voiceViewSnapshot(voiceId: string) {
  const values = lastView.get(voiceId);
  return values?.size ? Object.fromEntries(values) : null;
}

/**
 * Gain rail → wire: register how a remote IN|OUT flip reaches this voice's rail.
 */
export function registerVoiceGainChannelSurface(voiceId: string, setGainChannel: (channel: GainChannel) => void) {
  if (!voiceId || typeof setGainChannel !== 'function') return;
  gainChannelSurfaces.set(voiceId, setGainChannel);
}

/** Gain rail → wire: the rail unmounted (the remembered selection stays — see `lastGainChannel`). */
export function unregisterVoiceGainChannelSurface(voiceId: string) {
  gainChannelSurfaces.delete(voiceId);
}

/** The stage a freshly-mounting gain rail should open on, or null for its own default. */
export function voiceGainChannel(voiceId: string) {
  return lastGainChannel.get(voiceId) ?? null;
}

/**
 * @returns whether the rail may SHOW the flip. True outside a room (the rail is its own
 * owner, and nothing is remembered — no peer to converge with) and when the publisher took it;
 * false when the room refused: the switch is one shared view, and a press that cannot re-point it
 * must not flip a private copy that the holder's next snapshot would only snap back.
 */
export function notifyLocalGainChannel(voiceId: string, channel: GainChannel): boolean {
  if (!voiceId) return true; // single-orbiter: no per-deck identity to mirror
  if (channel !== 'input' && channel !== 'output') return false;
  if (!publishGainChannel) return true;
  if (lastGainChannel.get(voiceId) === channel) return true; // already the shared view
  // Publish BEFORE recording: a refused flip must leave the remembered shared view untouched, or
  // the next REAL mirror of that same stage would dedup against the poisoned entry and vanish.
  if (publishGainChannel(voiceId, channel) === false) return false;
  lastGainChannel.set(voiceId, channel);
  return true;
}

/** Wire → gain rail: mirror a remote IN|OUT flip (echo-guarded). Recorded even with no rail mounted. */
export function applyRemoteGainChannel(voiceId: string, channel: GainChannel) {
  if (!voiceId || (channel !== 'input' && channel !== 'output')) return;
  lastGainChannel.set(voiceId, channel); // record BEFORE the UI change so its notify dedups
  gainChannelSurfaces.get(voiceId)?.(channel);
}

/** The selection a freshly-mounting waveform panel should open on (null = no preset). */
export function voiceLoopSize(voiceId: string | null) {
  return lastLoopSize.get(voiceId as string) ?? null;
}

/** Waveform panel → wire: the local loop-subdivision selection changed — publish it. Outside a room
 *  (no publisher installed) this is a no-op and nothing is remembered: there is no peer to converge
 *  with, so a solo panel keeps its historical "reopening forgets the preset" behaviour and the map
 *  never accumulates entries for voices that come and go. */
export function notifyLocalLoopSize(voiceId: string | null, beats: number | null) {
  if (!voiceId || !publishLoopSize) return;
  const next = Number.isFinite(beats) ? beats : null;
  if (lastLoopSize.has(voiceId) && lastLoopSize.get(voiceId) === next) return;
  lastLoopSize.set(voiceId, next);
  publishLoopSize(voiceId, next);
}

/** Wire → waveform panel: mirror a remote loop-subdivision pick (echo-guarded). Recorded even with
 *  no panel mounted, so the panel opens on the room's selection rather than a stale local one. */
export function applyRemoteLoopSize(voiceId: string, beats: number | null) {
  if (!voiceId) return;
  const next = Number.isFinite(beats) ? beats : null;
  lastLoopSize.set(voiceId, next); // record BEFORE the UI change so its notify dedups, not echoes
  loopSizeSurfaces.get(voiceId)?.(next);
}

/** Voice UI → wire: the local interaction panel changed — publish it (no-op if unchanged / outside a room). */
export function notifyLocalPanel(voiceId: string | null, panelId: string | null) {
  if (!voiceId || lastPanel.get(voiceId) === panelId) return;
  lastPanel.set(voiceId, panelId);
  publishPanel?.(voiceId, panelId);
}

/** Voice UI → wire: the local Info panel opened/closed/switched — publish it. */
export function notifyLocalInfo(voiceId: string, mode: string | null) {
  if (!voiceId || lastInfo.get(voiceId) === mode) return;
  lastInfo.set(voiceId, mode);
  publishInfo?.(voiceId, mode);
}

/** Wire → voice UI: mirror a remote interaction-panel change (echo-guarded). Held until the
 *  voice's surface registers when it hasn't yet (snapshots can outrun the tile mount). */
export function applyRemotePanel(voiceId: string, panelId: string | null | undefined) {
  if (!voiceId || typeof panelId !== 'string' || panelId.length === 0) return;
  const surface = surfaces.get(voiceId);
  if (!surface?.activate) {
    pendingPanel.set(voiceId, panelId);
    return;
  }
  lastPanel.set(voiceId, panelId); // record BEFORE the UI change so its notify dedups, not echoes
  applyingRemotePanel = true;
  try {
    surface.activate(panelId);
  } finally {
    applyingRemotePanel = false;
  }
}

/** Wire → voice UI: mirror a remote Info-panel change (`null` = closed) (echo-guarded). Held
 *  until the voice's surface registers when it hasn't yet. */
export function applyRemoteInfo(voiceId: string, mode: string | null | undefined) {
  if (!voiceId) return;
  const next = mode == null ? null : mode;
  const surface = surfaces.get(voiceId);
  if (!surface?.setInfoMode) {
    pendingInfo.set(voiceId, next);
    return;
  }
  lastInfo.set(voiceId, next);
  surface.setInfoMode(next);
}

/** The voice's mirrored view state for a `player:state` snapshot ({ panelId, infoMode, loopSize }).
 *  Reads the same last-value maps the echo guard keeps, so it reflects local AND applied changes. */
export function voicePanelSnapshot(voiceId: string) {
  return {
    panelId: lastPanel.get(voiceId) ?? pendingPanel.get(voiceId) ?? null,
    infoMode: lastInfo.has(voiceId) ? (lastInfo.get(voiceId) ?? null) : (pendingInfo.get(voiceId) ?? null),
    loopSize: lastLoopSize.get(voiceId) ?? null,
    gainChannel: lastGainChannel.get(voiceId) ?? null,
  };
}

/** The room client registers how a local view-state change reaches the wire (owner-gated inside). */
export function setRoomPanelPublishers({ panel = null, info = null, loopSize = null, gainChannel = null, view = null }: {
  panel?: typeof publishPanel;
  info?: typeof publishInfo;
  loopSize?: typeof publishLoopSize;
  gainChannel?: typeof publishGainChannel;
  view?: typeof publishView;
} = {}) {
  publishPanel = typeof panel === 'function' ? panel : null;
  publishInfo = typeof info === 'function' ? info : null;
  publishLoopSize = typeof loopSize === 'function' ? loopSize : null;
  publishGainChannel = typeof gainChannel === 'function' ? gainChannel : null;
  publishView = typeof view === 'function' ? view : null;
}

/** Drop every registration (teardown / tests). */
export function resetPanelBridge() {
  surfaces.clear();
  lastPanel.clear();
  lastInfo.clear();
  pendingPanel.clear();
  pendingInfo.clear();
  loopSizeSurfaces.clear();
  lastLoopSize.clear();
  gainChannelSurfaces.clear();
  lastGainChannel.clear();
  // The view stores' appliers stay: they register once, when their module loads.
  lastView.clear();
  for (const pending of pendingView.values()) clearTimeout(pending.timer as ReturnType<typeof setTimeout>);
  pendingView.clear();
  lateView.clear();
  publishPanel = null;
  publishInfo = null;
  publishLoopSize = null;
  publishGainChannel = null;
  publishView = null;
}
