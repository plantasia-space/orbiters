/**
 * The conversion step of the backfill of Orbiters made on the old engine: reads the sessions Mycelium
 * dumped (`node scripts/34-backfill-legacy-orbiter-racks.js --dump=<file>` there), converts each one
 * into a rack record (src/rack/legacy.ts), and writes the plan Mycelium applies plus a report of what
 * each Orbiter kept and dropped. Writes nothing anywhere else: Mycelium does the writing.
 *
 *   npm run backfill:legacy -- <dump.json> <plan.json>
 *
 * Next to the plan: `<plan>.md`, the per-Orbiter report. Each plan entry carries the record, the
 * compile request its release sends (null when no dimension plays notes) and the release gate's
 * issues, a knob that drives nothing among them (the Studio holds such a release back); Mycelium refuses
 * an entry that has any.
 */
import fs from 'node:fs';
import { convertLegacySession, legacyStacksDesign, lookFromLegacy, type LegacyLook, type LegacyLookThemes, type LegacyReport } from '../src/rack/legacy';
import { lookFontOptions, lookTheme } from '../src/visual/lookTheme';
import { LEGACY_CATALOG } from './legacyCatalog';
import { rackReleaseIssues } from '../src/ui/react/studio/stage/stageCapabilities';
import { releaseProgramsRequest } from '../src/ui/react/studio/release/releasePrograms';
import { listUnmappedKnobs, type Rack } from '../src/ui/react/studio/rack/stageRack';
import type { RackIssue } from '../src/rack/types';

// The look an old-engine Orbiter showed: the classic editor's design in its stacks session, else the
// release's `orbiterColors` / `orbiterDesign`; the theme catalog tells which values only followed
// their theme.

/** The first family of a CSS font list, bare: `'Lato', sans-serif` → `lato`. */
const firstFamily = (family: string) => family.split(',')[0].trim().replace(/^['"]|['"]$/g, '').toLowerCase();

// The same reading of the catalog the Visual step resolves a look with, so a value the migration
// stored as the theme's is one the Panel shows as the theme's.
const catalogThemes: LegacyLookThemes = {
  theme(id) {
    const theme = lookTheme(id);
    return theme && { colors: theme.colors, fonts: theme.fonts };
  },
  fontId(family) {
    const wanted = firstFamily(family);
    return lookFontOptions().find((font) => firstFamily(font.family) === wanted)?.id;
  },
};

type LegacyOrbiter = {
  orbiterSession?: { stacks?: unknown; selection?: unknown } | null;
  orbiterColors?: Record<string, unknown> | null;
  orbiterDesign?: Record<string, unknown> | null;
  metadata?: { orbiterColors?: Record<string, unknown> | null; orbiterDesign?: Record<string, unknown> | null } | null;
} | null | undefined;

/** Its Panel, and the Ring it drew: the migration turns that Ring into each World dimension's Ring module. */
function legacyLookOf(orbiter: LegacyOrbiter): LegacyLook {
  const session = orbiter?.orbiterSession;
  return lookFromLegacy({
    design: legacyStacksDesign(session?.stacks, session?.selection),
    orbiterColors: orbiter?.orbiterColors ?? orbiter?.metadata?.orbiterColors,
    orbiterDesign: orbiter?.orbiterDesign ?? orbiter?.metadata?.orbiterDesign,
  }, catalogThemes);
}

interface DumpEntry {
  orbiterId: string;
  orbiterName: string;
  /** `release`: from the last release (written as the draft and a new release); `draft`: never released. */
  kind: 'release' | 'draft';
  releaseVersion: number | null;
  session: unknown;
  orbiterColors?: Record<string, unknown> | null;
  orbiterDesign?: Record<string, unknown> | null;
}

const args = process.argv.slice(2);
const options = args.filter((arg) => arg.startsWith('--'));
// It takes no options (an Orbiter is converted to the World alone, as a new one starts): one left over
// from an older run is refused, never read as a file.
if (options.length) {
  console.error(`unknown option ${options.join(' ')}; usage: npm run backfill:legacy -- <dump.json> <plan.json>`);
  process.exit(1);
}
const [dumpPath, planPath] = args;
if (!dumpPath || !planPath) {
  console.error('usage: npm run backfill:legacy -- <dump.json> <plan.json>');
  process.exit(1);
}

const dump: DumpEntry[] = JSON.parse(fs.readFileSync(dumpPath, 'utf8'));
const lines: string[] = [`# Old-engine backfill: ${dump.length} Orbiters`, ''];
const plan = dump.map((entry) => {
  const session = entry.session as { stacks?: unknown; selection?: unknown } | null;
  const look = legacyLookOf({ orbiterSession: session, orbiterColors: entry.orbiterColors, orbiterDesign: entry.orbiterDesign });
  const converted = convertLegacySession(entry.session, look, LEGACY_CATALOG);
  const issues = converted ? [...rackReleaseIssues(converted.record as Rack), ...unmappedIssues(converted.record as Rack)] : [];
  lines.push(...describe(entry, converted?.report ?? null, issues.map((issue) => `${issue.code} at ${issue.path}`)));
  return {
    orbiterId: entry.orbiterId,
    orbiterName: entry.orbiterName,
    kind: entry.kind,
    releaseVersion: entry.releaseVersion,
    record: converted?.record ?? null,
    programs: converted ? releaseProgramsRequest(converted.record as Rack) : null,
    issues,
    report: converted?.report ?? null,
  };
});

fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
fs.writeFileSync(planPath.replace(/\.json$/, '') + '.md', `${lines.join('\n')}\n`);
const refused = plan.filter((entry) => !entry.record || entry.issues.length);
console.log(`${plan.length} converted into ${planPath}; ${refused.length} refused${refused.length ? `: ${refused.map((e) => e.orbiterName).join(', ')}` : ''}`);

/** The knobs that drive nothing, as release issues: the Studio would not release the Orbiter again. */
function unmappedIssues(rack: Rack): RackIssue[] {
  return listUnmappedKnobs(rack).map(({ body, dimensionId, axis }) => ({
    code: 'UNMAPPED_KNOB',
    path: `bodies.${body}.dimensions[${dimensionId}].axes.${axis}`,
    message: `${body} ${dimensionId} ${axis.toUpperCase()} drives nothing`,
  }));
}

function describe(entry: DumpEntry, report: LegacyReport | null, issues: string[]): string[] {
  const what = entry.kind === 'release' ? `last release v${entry.releaseVersion} → draft + new release` : 'never released → draft only';
  const out = [`## ${entry.orbiterName} (${entry.orbiterId})`, '', `${what}`, ''];
  if (!report) return [...out, '**Not converted:** not an old-engine session.', ''];
  out.push('| Axis | Old | New | Drives | Dropped | Notes |', '| -- | -- | -- | -- | -- | -- |');
  for (const axis of report.axes) {
    if (!axis.from) continue;
    out.push(`| ${axis.dimension} ${axis.axis.toUpperCase()} | ${axis.from} | ${axis.to ?? '—'} | ${axis.mapped.join(', ') || '—'} | ${axis.dropped.join(', ') || '—'} | ${axis.notes.join('; ') || ''} |`);
  }
  const empty = report.axes.filter((axis) => !axis.from).map((axis) => `${axis.dimension} ${axis.axis.toUpperCase()}`);
  out.push('');
  if (empty.length) out.push(`Empty on the old engine: ${empty.join(', ')}.`);
  if (report.filled.length) out.push(`Empty knobs filled: ${report.filled.map((k) => `${k.dimension} ${k.axis.toUpperCase()} ${k.module} ${k.parameter}`).join(', ')}.`);
  if (report.off.length) out.push(`Switched off (nothing left for them): World ${report.off.join(', ')}.`);
  if (issues.length) out.push(`**Refused by the release gate:** ${issues.join('; ')}.`);
  out.push('');
  return out;
}
