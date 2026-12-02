/**
 * The weighing step of the backfill of release loads: reads the releases Mycelium dumped
 * (`node scripts/35-backfill-orbiter-release-loads.js --dump=<file>` there), weighs each one's saved rack
 * with the load meter (`orbiterLoad`, the reading the Studio sends with a release), and writes the plan
 * Mycelium applies. Writes nothing anywhere else: Mycelium does the writing.
 *
 *   npm run backfill:loads -- <dump.json> <plan.json>
 *
 * Each session is read as the Studio reads a stored one (`normalizeRack`), so the reading is the one its
 * meter shows. A release whose session is no current rack record (an old-engine one) is left out.
 */
import fs from 'node:fs';
import { orbiterLoad, type RackLike } from '../src/audio/modules/moduleLoad';
import { normalizeRack } from '../src/rack/normalize';

interface DumpEntry { orbiterId: string; name: string; version: number; session: { bodies?: unknown } | null }

const [dumpFile, planFile] = process.argv.slice(2);
if (!dumpFile || !planFile) {
  console.error('usage: npm run backfill:loads -- <dump.json> <plan.json>');
  process.exit(1);
}

const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8')) as DumpEntry[];
const plan = dump.flatMap((entry) => {
  try {
    const rack = normalizeRack(entry.session);
    if (!rack) return [];
    const { total, step } = orbiterLoad(rack as unknown as RackLike);
    return [{ orbiterId: entry.orbiterId, name: entry.name, version: entry.version, load: { total: Math.round(total * 10) / 10, step } }];
  } catch (error) {
    console.warn(`[weigh] ${entry.name || entry.orbiterId} v${entry.version}: not weighed (${String(error).slice(0, 80)})`);
    return [];
  }
});
fs.writeFileSync(planFile, JSON.stringify(plan, null, 2));
console.log(`[weigh] ${plan.length} of ${dump.length} release(s) weighed (${dump.length - plan.length} without a rack) → ${planFile}`);
