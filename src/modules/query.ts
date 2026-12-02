/** One query format for the local page and a hosted React frame. */
export interface ModuleQuery { moduleIds: string[]; set: Record<string, string>; source: string | null; dev: boolean }
export function parseModuleQuery(search: URLSearchParams): ModuleQuery | null {
  if (search.get('embed')?.trim().toLowerCase() !== 'module') return null;
  const moduleIds = (search.get('module') ?? '').split(',').map((id) => id.trim().replace(/^ps\./, ''));
  if (!moduleIds.length || moduleIds.some((id) => !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(id))) return null;
  const set: Record<string, string> = {};
  // `key:value`, split at the last colon: a key may be an LFO's (`bank:l1.hz:3`, the LFO slot 1's
  // connection `l1` reads), a value never holds one.
  for (const pair of (search.get('set') ?? '').split(',')) {
    const at = pair.lastIndexOf(':'); const key = pair.slice(0, at).trim(); const value = pair.slice(at + 1).trim();
    if (at > 0 && value && /^(?:[1-9]\d*\.)?(?:bank:[A-Za-z][A-Za-z0-9]*\.[a-z-]+|[A-Za-z_][A-Za-z0-9_]*)$/.test(key)) set[key] = value;
  }
  const source = search.get('source')?.trim() ?? '';
  return { moduleIds: moduleIds.map((id) => `ps.${id}`), set, source: /^[a-z]+$/.test(source) ? source : null, dev: search.get('dev') === '1' };
}
