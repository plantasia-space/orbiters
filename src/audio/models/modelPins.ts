/**
 * A released Orbiter's pinned generator models.
 *
 * At release, mycelium resolves every `model:builtin/<library>/<model>` in the rack to the model it was
 * then and stores it on the release (`release.metadata.models`): copied, never linked. A later edit of
 * the library changes new Orbiters, never released ones.
 *
 * As the Sampler's pins (samplePins.ts): the release normalizer points the release's rack at its pins,
 * each reference becoming `<ref>@<version>`, the pin kept under that name. Two released Orbiters that
 * pinned different versions of one model each play their own, and a draft (the Studio, which follows
 * the libraries' latest versions) never names a pin.
 *
 * No imports on purpose: the release normalizer reads this without pulling in the audio engine.
 */

/** One pin, as the release stores it (`metadata.models[ref]`); `model` has the manifest's model shape. */
export interface ModelPin {
  library: string;
  libraryName?: string;
  version: number;
  model: { ref: string; file: { hash: string; bytes: number }; credits?: { hash: string; bytes: number } | null } & Record<string, unknown>;
}

const pins = new Map<string, ModelPin>();
const listeners = new Set<() => void>();

const isPin = (pin: unknown): pin is ModelPin => {
  const p = pin as ModelPin | null;
  return Boolean(p && typeof p === 'object' && p.model && typeof p.model.ref === 'string' && p.model.file && typeof p.model.file.hash === 'string');
};

/**
 * Take a release's pins (`release.metadata.models`) and return its rack record with every pinned
 * reference versioned. Anything that isn't a pin is ignored; the record is copied, never mutated.
 */
export function pinModels<T>(session: T, models: unknown): T {
  if (!models || typeof models !== 'object') return session;
  const versioned = new Map<string, string>();
  for (const [ref, pin] of Object.entries(models as Record<string, unknown>)) {
    if (!isPin(pin) || ref.includes('@') || !Number.isInteger(pin.version)) continue;
    const name = `${ref}@${pin.version}`;
    pins.set(name, pin);
    versioned.set(ref, name);
  }
  if (!versioned.size) return session;
  listeners.forEach((listener) => listener());
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') return versioned.get(value) ?? value;
    if (!value || typeof value !== 'object' || depth > 24) return value;
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, walk(item, depth + 1)]));
  };
  return walk(session, 0) as T;
}

/** The pin a versioned reference names, if its release was loaded. */
export const pinnedModel = (ref: string): ModelPin | undefined => pins.get(ref);

/** Called when pins arrive. */
export function onModelPins(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Every model file a release's pins play (their decoders), by hash, each once, with its size. */
export function pinnedModelFiles(models: unknown): Array<{ hash: string; bytes: number }> {
  const files = new Map<string, number>();
  for (const pin of Object.values(models && typeof models === 'object' ? models as Record<string, unknown> : {})) {
    if (!isPin(pin)) continue;
    const file = pin.model.file;
    if (file?.hash) files.set(file.hash, Number(file.bytes) || 0);
  }
  return [...files].map(([hash, bytes]) => ({ hash, bytes }));
}
