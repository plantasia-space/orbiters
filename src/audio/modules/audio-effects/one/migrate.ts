import type { ModuleManifest, ParamValues } from '../../schema';

/**
 * A major whose parameter kept its meaning but changed its default: racks store only what the
 * author changed, so a rack that never moved `key` played the old default. Write it out; keep a
 * stored value as it is. The old default is read from the old major's own manifest.
 */
export function keepOldDefault(oldManifest: ModuleManifest, key: string) {
  const param = oldManifest.groups.flatMap((group) => group.params).find((p) => p.key === key);
  if (!param) throw new Error(`${oldManifest.id}@${oldManifest.version} has no parameter ${key}`);
  const oldDefault = param.default;
  return (params: ParamValues, _fromVersion: string): { params: ParamValues } => ({
    params: params[key] === undefined ? { ...params, [key]: oldDefault } : { ...params },
  });
}
