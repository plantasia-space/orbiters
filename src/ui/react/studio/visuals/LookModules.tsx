/**
 * @file src/ui/react/studio/visuals/LookModules.tsx
 * @description The two look modules at the start of every visual rack: the Panel (2D: how the play
 * panel looks — a theme, then fonts and colours that follow it or are their own) and the Ring (3D: the
 * scope ring around the body — on/off, colour, amplitude, radius, tilt). Each edits the look of the
 * body and dimension on show: the tied look every tied dimension shares, or the dimension's own once
 * that part is untied (its chip in the header). Every edit is a `look.*` capability.
 */
import { memo, useState, type CSSProperties } from 'react';
import { Monitor } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  ColorControl,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from 'plantasia.space-design/react';
import {
  ModulePanel,
  ModulePanelTile,
  SourceMark,
  ThemeSwatches,
  ThemeTile,
  TieChip,
  type ModuleScreenSceneFrame,
  type ModuleScreenSceneItem,
} from 'plantasia.space-design/react/module-components';

import { getT } from '../../../../i18n/index';
import {
  LOOK_COLORS,
  LOOK_FONTS,
  isUntied,
  lookOf,
  type LookColor,
  type LookFont,
  type LookPart,
  type RackRecord,
} from '../../../../rack';
import { fontPreviewFamily } from 'plantasia.space-design/theme';
import { lookFontOptions, lookThemes, resolvePanel, useLookCatalog, type ResolvedPanel } from '../../../../visual/lookTheme';
import type { BodyKey, DimensionId } from '../rack/stageRack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.visual.${key}`, { defaultValue, ...options }) as string;

/** The look modules' widths, px: the Panel's three tiles in one row, the Ring's two. */
// Room for every row at full length: a theme name beside each font and colour, the longest font name.
export const LOOK_WIDTH = Object.freeze({ panel: 500 });

const ICON: CSSProperties = { width: 14, height: 14, flex: 'none' };
const PORTAL = 'dark orb-studio__portal-surface';
const COLOR_NAMES: Record<LookColor, () => string> = {
  primary: () => tr('color.primary', 'Primary'),
  secondary: () => tr('color.secondary', 'Secondary'),
  highlight: () => tr('color.highlight', 'Highlight'),
};
const FONT_NAMES: Record<LookFont, () => string> = {
  title: () => tr('font.title', 'Title'),
  body: () => tr('font.body', 'Body'),
};

export interface LookModuleProps {
  session: Session;
  record: RackRecord;
  body: BodyKey;
  dimension: DimensionId;
  /** The drawer's module height (240–400 px). */
  drawerHeight: number;
}

/**
 * The tie chip of one part: untying is one press (the dimension takes a copy); tying again drops the
 * dimension's own copy, so it asks first.
 */
function useTie(session: Session, record: RackRecord, body: BodyKey, dimension: DimensionId, part: LookPart) {
  const [asking, setAsking] = useState(false);
  const untied = isUntied(record, body, dimension, part);
  const tie = (tied: boolean) => session.tieLook({ body, dimension, part, tied });
  const chip = (
    <TieChip
      tied={!untied}
      tiedLabel={tr('tied', 'Tied · all bodies')}
      untiedLabel={tr('untied', 'Untied · own look')}
      title={untied ? tr('tieHint', 'Use the shared look again') : tr('untieHint', 'Give this dimension its own look')}
      onToggle={() => (untied ? setAsking(true) : tie(false))}
    />
  );
  const confirm = (
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogContent className={PORTAL}>
        <AlertDialogHeader>
          <AlertDialogTitle>{tr('retieTitle', 'Use the shared look?')}</AlertDialogTitle>
          <AlertDialogDescription>{tr('retieDescription', "This dimension's own look is lost.")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tr('cancel', 'Cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => tie(true)}>{tr('retie', 'Use the shared look')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { untied, chip, confirm };
}

/** The Panel's type sample: "Aa" in the title and body faces, and a title line as play shows one. */
function TypeSample({ panel, numerals, tag }: { panel: ResolvedPanel; numerals: string; tag: string }) {
  const { title, body } = panel.fonts;
  return (
    <div className="orb-look__type">
      <div className="orb-look__type-pair">
        <span className="orb-look__type-one">
          <span className="orb-look__aa" style={{ fontFamily: title.font.family, color: panel.colors.primary.value }}>Aa</span>
          <span className="orb-look__type-label">{`${FONT_NAMES.title()} · ${title.font.label}`}</span>
        </span>
        <span className="orb-look__type-one">
          <span className="orb-look__aa orb-look__aa--body" style={{ fontFamily: body.font.family }}>Aa</span>
          <span className="orb-look__type-label">{`${FONT_NAMES.body()} · ${body.font.label}`}</span>
        </span>
      </div>
      <span className="orb-look__type-line" style={{ fontFamily: body.font.family }}>
        <span style={{ fontFamily: numerals }}>{tag}</span>
        {` · ${tr('sampleValue', 'Feedback 62 %')}`}
      </span>
    </div>
  );
}

/** A small panel in the look's colours: the dimensions (the picked one in accent C), a knob in primary, a mapping line in secondary. */
function MiniPanel({ panel, numerals, dimension }: { panel: ResolvedPanel; numerals: string; dimension: DimensionId }) {
  const { primary, secondary, highlight } = panel.colors;
  return (
    <div className="orb-look__mini">
      <div className="orb-look__dims" style={{ fontFamily: numerals }}>
        {(['I', 'II', 'III'] as const).map((id) => (
          <span key={id} data-picked={id === dimension || undefined} style={id === dimension ? { borderColor: highlight.value, color: highlight.value } : undefined}>{id}</span>
        ))}
      </div>
      <div className="orb-look__ctrl">
        <span className="orb-look__knob" style={{ '--orb-look-knob': primary.value } as CSSProperties} />
        <span className="orb-look__line" style={{ fontFamily: panel.fonts.body.font.family }}>
          {tr('sampleParam', 'Feedback')}
          <i style={{ '--orb-look-line': secondary.value } as CSSProperties} />
        </span>
      </div>
    </div>
  );
}

/** One colour row: its swatch (the picker), its name, and where its value comes from. */
export function ColorRow({ name, value, own, theme, onPick, onReset }: {
  name: string;
  value: string;
  own: boolean;
  theme: string;
  onPick: (color: string, mode: 'preview' | 'commit') => void;
  onReset: () => void;
}) {
  return (
    <div className="orb-look__row">
      <ColorControl
        className="orb-look__swatch"
        label={name}
        hideLabel
        value={value}
        onColorInput={({ color }) => onPick(color, 'preview')}
        onColorChange={({ color }) => onPick(color, 'commit')}
      />
      {name && <span className="orb-look__row-name">{name}</span>}
      <SourceMark className="orb-look__source" source={theme} own={own} ownLabel={tr('own', 'own')} onReset={onReset} resetLabel={tr('backTo', 'Back to {{theme}}', { theme })} />
    </div>
  );
}

export const PanelModule = memo(function PanelModule({ session, record, body, dimension, drawerHeight }: LookModuleProps) {
  useLookCatalog();
  const where = { body, dimension };
  const panel = resolvePanel(lookOf(record, body, dimension).panel);
  const numerals = resolvePanel(record.look.panel).fonts.title.font.family;
  const tie = useTie(session, record, body, dimension, 'panel');
  const themeName = panel.theme.label;
  const tag = `${tr(`body.${body}`, body === 'world' ? 'World' : body === 'moon' ? 'Moon' : 'Star')} ${dimension}`;
  return (
    <>
      <ModulePanel
        selectionId="panel"
        name={tr('panel', 'Panel')}
        sub="2D"
        icon={<Monitor aria-hidden style={ICON} />}
        drawerHeight={drawerHeight}
        width={LOOK_WIDTH.panel}
        actions={tie.chip}
        screen={{
          label: tr('type', 'Type'),
          children: <TypeSample panel={panel} numerals={numerals} tag={tag} />,
          side: { label: tr('colours', 'Colours'), children: <MiniPanel panel={panel} numerals={numerals} dimension={dimension} /> },
          sideRatio: 0.5,
        }}
      >
        <ModulePanelTile title={tr('theme', 'Theme')} lead width={128}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <ThemeTile
                name={themeName}
                colors={[panel.theme.colors.primary, panel.theme.colors.secondary, panel.theme.colors.highlight]}
                titleFont={fontFamily(panel.theme.fonts.title)}
                bodyFont={fontFamily(panel.theme.fonts.body)}
                aria-label={tr('themeOf', 'Theme: {{theme}}', { theme: themeName })}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className={`${PORTAL} orb-look__menu`}>
              <DropdownMenuRadioGroup value={panel.theme.id} onValueChange={(theme) => session.setLookTheme({ ...where, theme })}>
                {lookThemes().map((theme) => (
                  <DropdownMenuRadioItem key={theme.id} value={theme.id}>
                    <ThemeSwatches colors={[theme.colors.primary, theme.colors.secondary, theme.colors.highlight]} height={8} style={{ width: 36 }} />
                    <span style={{ fontFamily: fontFamily(theme.fonts.title) }}>{theme.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="orb-look__sets">{tr('themeSets', 'fonts + colours')}</span>
        </ModulePanelTile>
        <ModulePanelTile title={tr('fonts', 'Fonts')}>
          {LOOK_FONTS.map((key) => {
            const { font, own } = panel.fonts[key];
            return (
              <div key={key} className="orb-look__font">
                <span className="orb-look__font-label">{FONT_NAMES[key]()}</span>
                <div className="orb-look__row">
                  <DropdownMenu>
                    <DropdownMenuTrigger className="orb-look__font-pick" style={{ fontFamily: font.family }} aria-label={tr('fontOf', '{{which}} font: {{font}}', { which: FONT_NAMES[key](), font: font.label })}>
                      {font.label}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className={`${PORTAL} orb-look__menu`}>
                      <DropdownMenuRadioGroup value={font.id} onValueChange={(value) => session.setLookFont({ ...where, font: key, value: value === panel.theme.fonts[key] ? null : value })}>
                        {lookFontOptions().map((option) => (
                          <DropdownMenuRadioItem key={option.id} value={option.id} style={{ fontFamily: fontPreviewFamily(option.family) }}>{option.label}</DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <SourceMark className="orb-look__source" source={themeName} own={own} ownLabel={tr('own', 'own')} onReset={() => session.setLookFont({ ...where, font: key, value: null })} resetLabel={tr('backTo', 'Back to {{theme}}', { theme: themeName })} />
                </div>
              </div>
            );
          })}
        </ModulePanelTile>
        <ModulePanelTile title={tr('colours', 'Colours')}>
          {LOOK_COLORS.map((key) => (
            <ColorRow
              key={key}
              name={COLOR_NAMES[key]()}
              value={panel.colors[key].value}
              own={panel.colors[key].own}
              theme={themeName}
              onPick={(value, mode) => session.setLookColor({ ...where, color: key, value }, mode)}
              onReset={() => session.setLookColor({ ...where, color: key, value: null })}
            />
          ))}
        </ModulePanelTile>
      </ModulePanel>
      {tie.confirm}
    </>
  );
});

/** A font's CSS family by id (the catalog's), for drawing a theme in its own faces. */
function fontFamily(id: string): string | undefined {
  return lookFontOptions().find((font) => font.id === id)?.family;
}

/**
 * The Ring seen from the side: the planet, and the ring around it at its tilt and radius, its back
 * half faint behind the planet and its front half in the accent.
 */
export function ringScene(tilt: number, radius: number) {
  return (frame: ModuleScreenSceneFrame): readonly ModuleScreenSceneItem[] => {
    const cy = 0.5;
    const rx = Math.min(frame.half - 0.08, 0.32 + 0.22 * Math.min(radius, 2.5));
    const ry = rx * 0.2;
    const a = (tilt * Math.PI) / 180;
    const at = (t: number): [number, number] => {
      const x = rx * Math.cos(t);
      const y = ry * Math.sin(t);
      return [x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)];
    };
    const arc = (from: number, to: number) => Array.from({ length: 33 }, (_, i) => at(from + ((to - from) * i) / 32));
    return [
      { pts: [[-frame.half + 0.04, cy], [frame.half - 0.04, cy]], ink: 'muted', dash: '2 3', op: 0.35 },
      { pts: arc(0, Math.PI), ink: 'accent', op: 0.35 },
      { c: [0, cy], r: frame.unit * 0.17, ink: 'muted', fill: 'muted', fillOp: 0.55 },
      { pts: arc(Math.PI, 2 * Math.PI), ink: 'accent', w: 1.6 },
    ];
  };
}
