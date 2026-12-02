/**
 * A released Orbiter's pinned Sampler instruments.
 *
 * At release, mycelium resolves every `builtin:<library>/<instrument>` in the rack to the instrument
 * it was then and stores it on the release (`release.metadata.samples`): copied, never linked. A
 * later edit of the library changes new Orbiters, never released ones.
 *
 * The release normalizer takes the pins and points the release's rack at them: each reference
 * becomes `<ref>@<version>` (`builtin:vcsl/marimba@3`), and the pin is kept under that name. So two
 * released Orbiters that pinned different versions of one instrument each play their own, and a
 * draft (the Studio, which follows the libraries' latest versions) never names a pin. A versioned
 * reference with no pin in hand plays the library's live version.
 *
 * No imports on purpose: the release normalizer reads this without pulling in the audio engine.
 */

/** An instrument reference, parsed. `version` is set on a released Orbiter's pinned reference. */
export interface InstrumentRef { source: 'builtin'; library: string; instrument: string; version?: number }

const REF = /^builtin:([a-z0-9-]+)\/([a-z0-9-]+)(?:@(\d{1,9}))?$/;
export function parseInstrumentRef(ref: string): InstrumentRef | null {
  const match = REF.exec(ref);
  if (!match) return null;
  return { source: 'builtin', library: match[1], instrument: match[2], ...(match[3] ? { version: Number(match[3]) } : {}) };
}

/** One pin, as the release stores it. `instrument` has the manifest's instrument shape. */
export interface SamplePin {
  library: string;
  libraryName?: string;
  version: number;
  instrument: { id: string; zones: Array<{ sample: string }> } & Record<string, unknown>;
}

const pins = new Map<string, SamplePin>();

const isPin = (pin: unknown): pin is SamplePin => {
  const p = pin as SamplePin | null;
  return Boolean(p && typeof p === 'object' && Number.isInteger(p.version) && p.instrument && Array.isArray(p.instrument.zones));
};

/**
 * Take a release's pins (`release.metadata.samples`) and return its rack record with every pinned
 * reference versioned. Anything that isn't a pin is ignored; the record is copied, never mutated.
 */
export function pinRelease<T>(session: T, samples: unknown): T {
  if (!samples || typeof samples !== 'object') return session;
  const versioned = new Map<string, string>();
  for (const [ref, pin] of Object.entries(samples as Record<string, unknown>)) {
    if (!isPin(pin) || ref.includes('@')) continue;
    const name = `${ref}@${pin.version}`;
    pins.set(name, pin);
    versioned.set(ref, name);
  }
  if (!versioned.size) return session;
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') return versioned.get(value) ?? value;
    if (!value || typeof value !== 'object' || depth > 24) return value;
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, depth + 1)]));
  };
  return walk(session, 0) as T;
}

/** The pin a versioned reference names, if its release was loaded. */
export const pinnedInstrument = (ref: string): SamplePin | undefined => pins.get(ref);

/**
 * Every sample a release's pins play (`release.metadata.samples`), by hash, each once: what a download
 * has to store for its Samplers to sound with no connection.
 */
export function pinnedSampleHashes(samples: unknown): string[] {
  if (!samples || typeof samples !== 'object') return [];
  const hashes = new Set<string>();
  for (const pin of Object.values(samples as Record<string, unknown>)) {
    if (!isPin(pin)) continue;
    for (const zone of pin.instrument.zones) if (typeof zone?.sample === 'string' && zone.sample) hashes.add(zone.sample);
  }
  return [...hashes];
}

/**
 * The instruments a release's rack plays that it did NOT pin (`builtin:<library>/<instrument>`, each
 * once): a release made before pinning, or a reference the server left as it was. They play the
 * library's live version, which needs the network.
 */
export function unpinnedInstrumentRefs(session: unknown, samples: unknown): string[] {
  const pinned = samples && typeof samples === 'object' ? samples as Record<string, unknown> : {};
  const refs = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (typeof value === 'string') {
      const parsed = parseInstrumentRef(value);
      if (parsed && parsed.version === undefined && !isPin(pinned[value])) refs.add(value);
      return;
    }
    if (!value || typeof value !== 'object' || depth > 24) return;
    for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item, depth + 1);
  };
  walk(session, 0);
  return [...refs];
}
