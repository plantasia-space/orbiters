/**
 * @file src/visual/lookRuntime.ts
 * @description The one owner of what a voice shows of its Orbiter's look: it holds the record and
 * the body and dimension on show, and applies their look (the Panel's colours and faces) whenever
 * either changes. It also says which World dimension is on show, which is the one whose Ring draws
 * (the Ring is a visual module: this lends it only the colour it draws in without its own). Play follows the World's dimension switches; the Studio takes over while it
 * is open and shows the body and dimension picked on its stage, its edits applying live.
 *
 * The colours and the body face go through `applyDesignSettings`, the vars the play UI has always
 * read (`--color1/2/3`, `--orbiters-font-family`). Two title faces: the dimension's own
 * (`--orbiters-font-title`) and the tied look's (`--orbiters-font-title-tied`), which the I / II / III
 * numerals use, so they never change face between dimensions.
 */
import { lookOf, worldDimensionOf, type BodyKey, type DimensionId, type RackRecord } from '../rack';
import { lookTheme, resolvePanel, subscribeLookCatalog } from './lookTheme';
import type { RingHandle } from './scene/ringHandle';

/** The look's colours and body face, as the play UI reads them. A colour left out goes back to the page's. */
interface DesignSettings {
  colorPrimary?: string;
  colorSecondary?: string;
  highlight?: string;
  fontFamily?: string;
}

/**
 * Writes the look's vars on a voice's theme root (a multi tile's cell, so each tile shows its own
 * Orbiter's colours; null: the document, where they reach everything), then tells their readers.
 */
function applyDesignSettings(design: DesignSettings, themeRoot: HTMLElement | null): void {
  const root = themeRoot ?? document.documentElement;
  // `--color3` is the look's highlight: the play UI reads it as `--highlight` (orbitersUI.css).
  for (const [name, value] of [['--color1', design.colorPrimary], ['--color2', design.colorSecondary], ['--color3', design.highlight]] as const) {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
  if (design.fontFamily) {
    root.style.setProperty('--orbiters-font-family', design.fontFamily);
    // The design-lib components read --font-sans; this root's look face is theirs too.
    root.style.setProperty('--font-sans', design.fontFamily);
    // The page's own body face belongs to the document-level look; a tile's stays in its cell.
    if (root === document.documentElement) document.body.style.fontFamily = `var(--orbiters-font-family, ${design.fontFamily})`;
  }
  document.dispatchEvent(new CustomEvent('orbiters:design-updated', { detail: { design } }));
}

export interface LookRuntimeOptions {
  /** Where the voice's theme vars go (its tile in a multi view); null: the document. */
  themeRoot: HTMLElement | null;
  /** The voice's Ring: told the look's colour, and whether a record runs it. */
  ring: Pick<RingHandle, 'setThemeColor' | 'setManaged'> | null;
  /** The voice this runtime belongs to, to tell its own dimension switches from a sibling tile's. */
  voiceId?: string | null;
}

export interface LookRuntime {
  /**
   * The Orbiter's record. `loaded`: a new Orbiter arrived (whatever it shows is applied again, over
   * the last one's). Null: no record to read, and the title faces go back to their defaults.
   */
  setRecord(record: RackRecord | null, options?: { loaded?: boolean }): void;
  /** Show this body and dimension's look. */
  show(body: BodyKey, dimension: DimensionId): void;
  /** The Studio drives what is shown while it is open; play's dimension switches are ignored until released. */
  drive(byStudio: boolean): void;
  /**
   * Whether a World dimension is the one on show: the one picked, or, while the Studio shows a Moon or
   * the Star, the one play is on. Its visual rack's Ring is the one that draws.
   */
  showsWorld(dimension: DimensionId): boolean;
  dispose(): void;
}

export function createLookRuntime({ themeRoot, ring, voiceId = null }: LookRuntimeOptions): LookRuntime {
  let record: RackRecord | null = null;
  let body: BodyKey = 'world';
  let dimension: DimensionId = 'I';
  let studio = false;
  /** The World dimension play is on, kept while the Studio drives, to go back to when it closes. */
  let playDimension: DimensionId = 'I';
  /** What was last applied, so an edit elsewhere in the record costs nothing. */
  let applied = '';
  /**
   * Nothing to show: the title faces go back to their defaults, and the highlight is the default
   * theme's, so the play UI always has one (the other colours stay as they are).
   */
  const reset = () => {
    applied = '';
    if (typeof document === 'undefined') return;
    const root = themeRoot ?? document.documentElement;
    const highlight = lookTheme(null)?.colors.highlight;
    if (highlight) {
      root.style.setProperty('--color3', highlight);
      // Its readers (the portal container copies the look's tokens) follow it, as after any apply.
      document.dispatchEvent(new CustomEvent('orbiters:design-updated', { detail: { design: { highlight } } }));
    }
    root.style.removeProperty('--orbiters-font-title');
    root.style.removeProperty('--orbiters-font-title-tied');
    ring?.setThemeColor(null);
  };

  const apply = () => {
    if (typeof document === 'undefined') return;
    if (!record) return reset();
    const look = lookOf(record, body, dimension);
    const tied = record.look.panel;
    const key = JSON.stringify([look.panel, tied.theme, tied.fonts.title ?? null]);
    if (key === applied) return;
    applied = key;
    const panel = resolvePanel(look.panel);
    applyDesignSettings({
      colorPrimary: panel.colors.primary.value,
      colorSecondary: panel.colors.secondary.value,
      highlight: panel.colors.highlight.value,
      fontFamily: panel.fonts.body.font.family,
    }, themeRoot);
    const root = themeRoot ?? document.documentElement;
    root.style.setProperty('--orbiters-font-title', panel.fonts.title.font.family);
    // The numerals' face is always the tied look's title.
    root.style.setProperty('--orbiters-font-title-tied', resolvePanel(tied).fonts.title.font.family);
    // A Ring without a colour of its own draws in the look's primary.
    ring?.setThemeColor(panel.colors.primary.value);
  };

  const onDimension = (event: Event) => {
    const detail = (event as CustomEvent<{ activeDimensionId?: string; voiceId?: string | null }>).detail;
    if (detail?.voiceId != null && detail.voiceId !== voiceId) return;
    const next = worldDimensionOf(detail?.activeDimensionId);
    if (!next) return;
    playDimension = next;
    if (studio || (body === 'world' && next === dimension)) return;
    body = 'world';
    dimension = next;
    apply();
  };
  if (typeof document !== 'undefined') document.addEventListener('orbiters:dimension-changed', onDimension);
  // The dashboard's published catalog replaced the baked one: what is on show may resolve differently.
  const offCatalog = subscribeLookCatalog(() => {
    applied = '';
    apply();
  });
  // Until an Orbiter arrives, the default theme's highlight.
  reset();

  return {
    setRecord(next, { loaded = false } = {}) {
      if (next === record && !loaded) return;
      record = next;
      if (loaded) applied = '';
      // With a record, the Ring shows only while a Ring module of its visual racks holds it.
      ring?.setManaged(!!record);
      apply();
    },
    show(nextBody, nextDimension) {
      if (nextBody === body && nextDimension === dimension) return;
      body = nextBody;
      dimension = nextDimension;
      apply();
    },
    drive(byStudio) {
      if (studio === byStudio) return;
      studio = byStudio;
      // Handed back: play shows the World dimension it is on, whatever the Studio last showed.
      if (!byStudio && (body !== 'world' || dimension !== playDimension)) {
        body = 'world';
        dimension = playDimension;
        apply();
      }
    },
    showsWorld: (at) => (body === 'world' ? dimension : playDimension) === at,
    dispose() {
      if (typeof document !== 'undefined') document.removeEventListener('orbiters:dimension-changed', onDimension);
      offCatalog();
      record = null;
    },
  };
}
