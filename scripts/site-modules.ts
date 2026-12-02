/**
 * The module catalog reduced to what the site's Orbiter card needs (`siteModuleCatalog`), written
 * into a checkout of plantasia.space-root (`src/lib/orbiter-modules.generated.json`). The file ships
 * with every card on the site.
 *
 *   npm run site:modules -- <a checkout of plantasia.space-root>            writes the file
 *   npm run site:modules -- <a checkout of plantasia.space-root> --check    fails when it is stale
 *
 * From a worktree slot the site's own slot is `../../plantasia.space-root.worktrees/wt-N`. Run it
 * again whenever a module, a parameter or a caption changes; the file is never edited by hand.
 */
import fs from 'node:fs';
import path from 'node:path';
import { siteModuleCatalog } from '../src/audio/modules/siteCatalog';

const SITE_PACKAGE = 'plantasia.space-code';
const TARGET = 'src/lib/orbiter-modules.generated.json';

/** Why `root` is not a checkout of the site, or null when it is one. */
function siteProblem(root: string | undefined): string | null {
  if (!root) return 'no checkout given';
  const manifest = path.join(root, 'package.json');
  if (!fs.existsSync(manifest)) return `${path.resolve(root)} holds no package.json`;
  const { name } = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { name?: string };
  return name === SITE_PACKAGE ? null : `${path.resolve(root)} is ${name ?? 'unnamed'}, not ${SITE_PACKAGE}`;
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const root = args.find((arg: string) => !arg.startsWith('--'));
const problem = siteProblem(root);
if (!root || problem) {
  console.error(`${problem}\nusage: npm run site:modules -- <a checkout of plantasia.space-root> [--check]`);
  process.exit(2);
}

const modules = siteModuleCatalog();
const count = Object.keys(modules).length;

const file = path.join(root, TARGET);
const content = `${JSON.stringify(modules, null, 2)}\n`;
if (check) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
    console.error(`${file} is stale: run npm run site:modules -- ${root}`);
    process.exit(1);
  }
  console.log(`${count} modules, up to date: ${file}`);
} else {
  fs.writeFileSync(file, content);
  console.log(`${count} modules → ${file}`);
}
