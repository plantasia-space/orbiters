/**
 * How late a module plays its input, with its values: the `latency` its definition declares, read
 * with the manifest's defaults under the slot's own values. A bypassed module, an unknown one, or one
 * that declares nothing adds nothing (most units work sample by sample, inside the audio block).
 */
import { MODULE_CATALOG } from './catalog';
import { listParams, type PanelContext, type ParamValues } from './schema';
import type { BodyKey, RackSlot } from '../../rack';
import { slotIsSilent } from './power';

/** A slot as the rack keeps it, or as the Studio shows it (with the engine's live bypass). */
type LatencySlot = Pick<RackSlot, 'moduleId' | 'params'> & { bypass?: number };

/** Each manifest's defaults, made once. */
const DEFAULTS = new WeakMap<object, ParamValues>();
function defaultsOf(manifest: Parameters<typeof listParams>[0]): ParamValues {
  if (!manifest) return {};
  let full = DEFAULTS.get(manifest);
  if (!full) {
    full = {};
    for (const { param } of listParams(manifest)) full[param.key] = param.default;
    DEFAULTS.set(manifest, full);
  }
  return full;
}

export function slotLatencyMs(slot: LatencySlot, body: BodyKey, values: ParamValues = slot.params, context: PanelContext = {}): number {
  if (slotIsSilent(slot)) return 0;
  const definition = MODULE_CATALOG.get(slot.moduleId);
  if (!definition?.latency) return 0;
  const ms = definition.latency({ ...defaultsOf(definition.manifest), ...values }, body, context);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}
