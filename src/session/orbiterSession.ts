/**
 * The page's session record: which track, Orbiter and world were asked for, what they resolved to,
 * and how the load went. The data manager and the session services write it; the Studio and the
 * boot read it. Seeded once from the page's URL. Nothing outside the page reads or writes it.
 */
import { getPlatformDefaults } from '../api/clientConfig';
import { sessionShape } from './sessionShape';
import { getWorldInteractionModeFromUrl } from '../utils/urlParams';

/** The Studio (edit mode) edits against an audio, so it needs one under any Orbiter. Fixed for the page. */
const EDITING = typeof window !== 'undefined' && getWorldInteractionModeFromUrl() === 'edit';

const DESCRIPTOR_KEYS = [
  'trackId',
  'trackVersion',
  'orbiterId',
  'orbiterVersion',
  'entangledWorldId',
  'entangledWorldVersion',
] as const;

type DescriptorKey = (typeof DESCRIPTOR_KEYS)[number];

/** Which track, orbiter and world a session names, each id a trimmed string or null. */
export type SessionDescriptor = Partial<Record<DescriptorKey, string | null>>;

/** An error entry, kept as it was written. */
export type SessionError = Record<string, unknown>;

/** What was asked for, what it resolved to, and how that went. */
export interface OrbiterSession {
  requested: SessionDescriptor;
  resolved: SessionDescriptor;
  source: string;
  status: string;
  errors: SessionError[];
  updatedAt: number;
}

/** A change to the session. Descriptors arrive raw (aliases allowed) and are sanitized on merge. */
interface SessionPatch {
  requested?: Record<string, unknown>;
  resolved?: Record<string, unknown>;
  status?: string;
  source?: string;
  errors?: unknown;
}

interface SessionCallOptions {
  source?: string;
  status?: string;
  errors?: unknown;
}

const DESCRIPTOR_ALIASES: Record<DescriptorKey, string[]> = {
  trackId: ['trackId'],
  trackVersion: ['trackVersion'],
  orbiterId: ['orbiterId', 'engineId'],
  orbiterVersion: ['orbiterVersion', 'engineVersion'],
  entangledWorldId: ['entangledWorldId', 'worldId'],
  entangledWorldVersion: ['entangledWorldVersion', 'worldVersion'],
};

function createInitialSession(): OrbiterSession {
  const descriptor: SessionDescriptor = {
    trackId: getPlatformDefaults().trackId,
    trackVersion: null,
    orbiterId: null,
    orbiterVersion: null,
    entangledWorldId: null,
    entangledWorldVersion: null,
  };
  return {
    requested: descriptor,
    resolved: { ...descriptor },
    source: 'fallback',
    status: 'idle',
    errors: [],
    updatedAt: Date.now(),
  };
}

function sanitizeId(value: unknown): string | null {
  if (value == null) return null;
  const str = typeof value === 'string' ? value.trim() : String(value).trim();
  return str.length ? str : null;
}

function cloneSession(session: OrbiterSession): OrbiterSession {
  return {
    requested: { ...session.requested },
    resolved: { ...session.resolved },
    source: session.source,
    status: session.status,
    errors: session.errors.map((err) => ({ ...err })),
    updatedAt: session.updatedAt,
  };
}

function descriptorsEqual(a: SessionDescriptor, b: SessionDescriptor): boolean {
  return DESCRIPTOR_KEYS.every((key) => (a[key] ?? null) === (b[key] ?? null));
}

function sessionsEqual(a: OrbiterSession, b: OrbiterSession): boolean {
  return (
    descriptorsEqual(a.requested, b.requested) &&
    descriptorsEqual(a.resolved, b.resolved) &&
    a.status === b.status &&
    a.source === b.source &&
    JSON.stringify(a.errors) === JSON.stringify(b.errors)
  );
}

function sanitizeDescriptor(input: Record<string, unknown> = {}): SessionDescriptor {
  const result: SessionDescriptor = {};
  DESCRIPTOR_KEYS.forEach((key) => {
    const alias = DESCRIPTOR_ALIASES[key].find((name) => Object.prototype.hasOwnProperty.call(input, name));
    if (alias) result[key] = sanitizeId(input[alias]);
  });
  return result;
}

function mergeDescriptor(base: SessionDescriptor, patch: SessionDescriptor = {}): SessionDescriptor {
  const merged: SessionDescriptor = { ...base };
  DESCRIPTOR_KEYS.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
  });
  // Nothing that opens: the default audio stands in. An Orbiter on its own stays on its own in play;
  // the Studio always edits against an audio.
  const shape = sessionShape(merged);
  if (!shape || (shape === 'orbiter' && EDITING)) {
    merged.trackId = getPlatformDefaults().trackId;
  }
  return merged;
}

function normalizeErrors(errors: unknown): SessionError[] {
  if (!errors) return [];
  if (!Array.isArray(errors)) return [typeof errors === 'object' ? { ...errors } : { message: String(errors) }];
  return errors.map((err: unknown) => (err && typeof err === 'object' ? { ...err } : { message: String(err) }));
}

function applySessionPatch(patch: SessionPatch, source: string): OrbiterSession {
  const previous = sessionState;
  const next = cloneSession(previous);

  next.requested = mergeDescriptor(next.requested, patch.requested ? sanitizeDescriptor(patch.requested) : {});
  next.resolved = mergeDescriptor(next.resolved, patch.resolved ? sanitizeDescriptor(patch.resolved) : {});
  // Resolved at least mirrors what was requested.
  next.resolved = mergeDescriptor(next.resolved, next.requested);
  if (patch.status !== undefined) next.status = patch.status;
  next.source = patch.source ?? source;
  if (patch.errors !== undefined) next.errors = normalizeErrors(patch.errors);
  next.updatedAt = Date.now();

  if (sessionsEqual(previous, next)) return cloneSession(sessionState);
  sessionState = next;
  if (typeof window !== 'undefined') {
    // The Studio follows the loaded Orbiter through this event.
    window.dispatchEvent(new CustomEvent('orbiters:state-updated', { detail: { session: cloneSession(sessionState), source: sessionState.source } }));
  }
  return cloneSession(sessionState);
}

/** The ids the page's URL names, if any: they seed what is requested. */
function descriptorFromUrl(): SessionDescriptor | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search || '');
  const descriptor: SessionDescriptor = {};
  (Object.entries(DESCRIPTOR_ALIASES) as [DescriptorKey, string[]][]).forEach(([key, aliases]) => {
    const alias = aliases.find((name) => params.has(name));
    if (alias) descriptor[key] = sanitizeId(params.get(alias));
  });
  return Object.keys(descriptor).length ? descriptor : null;
}

let sessionState = createInitialSession();
const urlDescriptor = descriptorFromUrl();
if (urlDescriptor) applySessionPatch({ requested: urlDescriptor, status: 'loading' }, 'url');

export function getOrbiterSession(): OrbiterSession {
  return cloneSession(sessionState);
}

export function setOrbiterSession(
  descriptor: Record<string, unknown> = {},
  { resolved, source = 'session-set', status, errors }: SessionCallOptions & { resolved?: Record<string, unknown> } = {},
): OrbiterSession {
  return applySessionPatch({ requested: descriptor, resolved, status, errors, source }, source);
}

export function updateOrbiterSession(
  partial: SessionPatch = {},
  { source = 'session-update', status, errors }: SessionCallOptions = {},
): OrbiterSession {
  return applySessionPatch({
    ...partial,
    status: status !== undefined ? status : partial.status,
    errors: errors !== undefined ? errors : partial.errors,
    source,
  }, source);
}

export function resolveOrbiterSession(
  resolution: Record<string, unknown> = {},
  { source = 'session-resolution', status = 'resolved', errors }: SessionCallOptions = {},
): OrbiterSession {
  return applySessionPatch({ resolved: resolution, status, errors, source }, source);
}
