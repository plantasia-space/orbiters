/**
 * @file src/ui/react/regions/LatentModelMenu.tsx
 * @description A Latent Generator's model, picked from one menu: every offered model of the Generator
 * models libraries under its section, each with its kind's glyph, so what the generator makes reads at
 * a glance. The sections are data (the dashboard's menu sections, in their order); a model with none
 * sits under its kind's word (Percussion, Melody, Voices). Deprecated models are not offered, except the
 * one the slot plays (listed so it stays checked and can be kept). A pick writes the kind and the model together (one edit; a
 * voices model's routes start again: its first voice here). The list is the libraries' (read once a
 * session), so a new style needs no app change. Only the models: what one learned from stays out of a
 * playing mindset (Bruna, 22 Oct). The design library's DropdownMenu; the drawer's tile and the play
 * surface show the same menu.
 *
 * A voices model's routes (`VoiceRoute`, `LatentVoiceRoutes`): each voice's own menu of where it plays,
 * this dimension, another of the same body, or Off. A dimension that can't take a voice is listed
 * dimmed with why (Clock SPEC §10): a module that makes its own notes leads it, its instrument plays
 * no notes, or a lower-numbered dimension already sends it voices.
 */
import * as React from 'react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from 'plantasia.space-design/react';
import { Icon } from 'plantasia.space-design/icons';
import {
  knownCategories, knownModels, loadModelLibraries, modelLibrariesLoaded, modelLibrariesVersion, onModelLibraries, pickableModels,
  type ModelCategory, type ModelEntry,
} from '../../../audio/models/modelLibrary';
import { latentReadingsVersion, onLatentReadings } from '../../../audio/models/latentPlayer';
import {
  KINDS, KIND_ICON, KIND_WORD, VOICE_OFF, kindOf, modelTitle, replacedNotice, resolveModel, routesValue, siblingDimension, styleOf, type SlotKind,
} from '../../../audio/modules/midi-effects/latentGenerator/v1/loop';
import { dimensionNumeral } from '../../../audio/notes/clock';
import { DIMENSION_IDS } from '../../../rack/constants';
import type { LatentVoiceReading } from '../../../audio/modules/schema';
import { useEngineModules } from '../engine/EngineContext';
import { ownerOf, playsNotes, sendsVoices } from './clockSources';
import type { EngineModuleSlot } from '../engine/engineTypes';
import { slotIsOff } from '../../../audio/modules/power';

type Values = Record<string, number | string>;
type ModelPick = { kind: SlotKind; model: string; voices: string };

/** A long model name stays in its tile: the button never grows past it, the name ends in "…" (its hint says it whole). */
const FIT = { gap: 6, maxWidth: '100%', minWidth: 0 } as const;
const CUT: React.CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 };
const MODEL_HINT = 'The model that plays: percussion, a melody or several voices, in a style. A voices model sends each voice where you pick, under its name';

interface MenuSection {
  key: string;
  label: string;
  icon: string;
  models: ModelEntry[];
}

/**
 * The menu's sections: each category that holds an offered model, in its order, then each kind's word
 * for the models with none (or one no longer listed).
 */
export function menuSections(models: readonly ModelEntry[], categories: readonly ModelCategory[]): MenuSection[] {
  const listed = new Set(categories.map((c) => c.id));
  const named = categories.map((c) => ({ key: `category:${c.id}`, label: c.name, models: models.filter((m) => m.category === c.id) }));
  const rest = models.filter((m) => !m.category || !listed.has(m.category));
  const kinds = [...KINDS, 'voices' as const].map((k) => ({ key: `kind:${k}`, label: KIND_WORD[k], models: rest.filter((m) => m.kind === k) }));
  return [...named, ...kinds].filter((section) => section.models.length)
    .map((section) => ({ ...section, icon: KIND_ICON[section.models[0].kind] }));
}

/** The slot's routes name at least one of this model's voices (a replacement kept keeps them only then). */
const routesFit = (model: ModelEntry, routes: unknown): boolean => {
  const text = String(routes ?? '');
  const ids = new Set(text.split(';').map((pair) => pair.split('=')[0]?.trim()));
  return !text.trim() || (model.voices ?? []).some((v) => ids.has(v.id));
};

/** The libraries' models, re-read as they arrive; the first use reads them. */
export function useModelLibraries(): void {
  React.useSyncExternalStore(onModelLibraries, modelLibrariesVersion);
  React.useEffect(() => { void loadModelLibraries().catch(() => {}); }, []);
}

export function LatentModelMenu({ values, onPick, side = 'top', disabled = false }: {
  values: Values;
  /** The kind, the model's reference and the routes, as one edit. */
  onPick: (changes: ModelPick) => void;
  side?: 'top' | 'bottom';
  disabled?: boolean;
}) {
  useModelLibraries();
  const kind = kindOf(values);
  const resolved = resolveModel(values);
  const model = resolved.entry;
  // The library model playing is always listed, offered or not (a deprecated one it names, or a
  // replacement), so it stays checked and can be kept; a release's pin never is.
  const offered = pickableModels();
  const playing = model && !offered.some((m) => m.ref === model.ref) ? knownModels().find((m) => m.ref === model.ref) : undefined;
  const models = playing ? [...offered, playing] : offered;
  const sections = menuSections(models, knownCategories());
  const title = modelTitle(model, kind);
  const notice = replacedNotice(values, resolved);
  const section = (label: string, icon: string, first: boolean) => (
    <>
      {!first && <DropdownMenuSeparator />}
      <DropdownMenuLabel style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, opacity: 0.75 }}>
        <Icon name={icon} style={{ width: 13, height: 13 }} aria-hidden />
        {label}
      </DropdownMenuLabel>
    </>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} data-hint={`${title}${notice ? ` · ${notice}` : ''} · ${MODEL_HINT}`} style={FIT}>
          <Icon name={KIND_ICON[model?.kind ?? kind]} style={{ width: 14, height: 14, flex: 'none' }} aria-hidden />
          <span style={CUT}>{title}</span>
          {notice && <span style={{ flex: 'none', opacity: 0.7 }}>· replaced</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} className="dark orb-studio__portal-surface" style={{ minWidth: 200 }}>
        <DropdownMenuRadioGroup value={model?.ref ?? ''} onValueChange={(ref) => {
          const picked = models.find((m) => m.ref === ref);
          // The model already playing, picked again: nothing to write, unless it is a replacement, which the
          // slot names from then on, keeping the routes it plays now.
          if (picked && (picked.ref !== model?.ref || resolved.replaced)) onPick({ kind: picked.kind, model: picked.ref, voices: picked.ref === model?.ref && routesFit(picked, values.voices) ? String(values.voices ?? '') : '' });
        }}>
          {sections.length ? sections.map((s, i) => {
            // A section of one kind names its models by style; one that mixes kinds says the kind too.
            const mixed = s.models.some((m) => m.kind !== s.models[0].kind);
            return (
              <React.Fragment key={s.key}>
                {section(s.label, s.icon, i === 0)}
                {s.models.map((m) => (
                  <DropdownMenuRadioItem key={m.ref} value={m.ref}>{m.kind === 'voices' ? m.name : mixed ? modelTitle(m, m.kind) : styleOf(m)}</DropdownMenuRadioItem>
                ))}
              </React.Fragment>
            );
          }) : <DropdownMenuLabel style={{ fontWeight: 400, opacity: 0.5 }}>{modelLibrariesLoaded() ? 'None yet' : 'Loading…'}</DropdownMenuLabel>}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A dimension a voice can be sent to: its numeral, and why it can't take one (null: it can). */
export interface VoiceTarget {
  numeral: string;
  why: string | null;
}


/**
 * Where a voice of `dimensionId`'s generator can play: its own dimension, then every other of its body
 * in order, each with why it can't take one. `sends`: what every dimension's generator sends where (its
 * reading's voices), so a dimension a lower-numbered one already sends to says so.
 */
export function voiceTargets(
  chains: Readonly<Record<string, readonly EngineModuleSlot[]>>, dimensionId: string,
  sends: ReadonlyArray<{ dimension: string; to: readonly string[] }>,
): VoiceTarget[] {
  const here = dimensionNumeral(dimensionId);
  const rank = (numeral: string) => (DIMENSION_IDS as readonly string[]).indexOf(numeral);
  return DIMENSION_IDS.map((numeral): VoiceTarget => {
    if (numeral === here) return { numeral, why: null };
    const chain = chains[siblingDimension(dimensionId, numeral)] ?? [];
    const owner = ownerOf(chain);
    if (owner) return { numeral, why: `${numeral} plays its own ${owner}` };
    if (!playsNotes(chain)) return { numeral, why: `${numeral} plays no notes` };
    const first = sends
      .filter((s) => s.dimension !== dimensionId && siblingDimension(s.dimension, here) === dimensionId && s.to.includes(numeral))
      .map((s) => dimensionNumeral(s.dimension))
      .sort((a, b) => rank(a) - rank(b))[0];
    return first && rank(first) < rank(here) ? { numeral, why: `${numeral} plays ${first}'s voices` } : { numeral, why: null };
  });
}

/** Every dimension's generator's voices as it reads now, and where they can go from `dimensionId`. */
function useVoices(dimensionId: string | null | undefined): { voices: readonly LatentVoiceReading[]; targets: VoiceTarget[] } {
  const modules = useEngineModules();
  // What it reads, cheaply (chains change every frame an axis moves): the readings' version and each
  // chain's modules and power. The voices and targets are worked out only when that changes.
  const read = React.useCallback(() => (dimensionId
    ? `${latentReadingsVersion()};${Object.entries(modules.getChains()).map(([d, chain]) => `${d}:${chain.map((s) => `${s.moduleId}${slotIsOff(s) ? '-' : ''}`).join(',')}`).join(';')}`
    : ''), [modules, dimensionId]);
  const subscribe = React.useCallback((listener: () => void) => {
    const stop = onLatentReadings(listener);
    const unsubscribe = modules.subscribe(listener);
    return () => { stop(); unsubscribe(); };
  }, [modules]);
  const key = React.useSyncExternalStore(subscribe, read);
  return React.useMemo(() => {
    if (!key || !dimensionId) return { voices: [], targets: [] };
    const chains = modules.getChains();
    // Only generators that play send (an Idle one sends nothing, as the engine has it).
    const sends = Object.entries(chains).flatMap(([dimension, chain]) => {
      const voices = sendsVoices(chain) ? modules.latentReading(dimension)?.voices : undefined;
      return voices ? [{ dimension, to: voices.flatMap((v) => (v.to ? [v.to] : [])) }] : [];
    });
    return { voices: modules.latentReading(dimensionId)?.voices ?? [], targets: voiceTargets(chains, dimensionId, sends) };
  }, [key, dimensionId, modules]);
}

/** One voice's menu of where it plays: its numeral closed ("III", "Off"), the dimensions open, dimmed with why where it can't. */
export function VoiceRoute({ voice, voices, targets, onPick, side = 'top', disabled = false }: {
  voice: Pick<LatentVoiceReading, 'id' | 'name' | 'to'>;
  voices: readonly Pick<LatentVoiceReading, 'id' | 'to'>[];
  targets: readonly VoiceTarget[];
  onPick: (changes: { voices: string }) => void;
  side?: 'top' | 'bottom';
  disabled?: boolean;
}) {
  const pick = (to: string) => onPick({ voices: routesValue(voices.map((v) => ({ id: v.id, to: v.id === voice.id ? (to === VOICE_OFF ? null : to) : v.to }))) });
  const blocked = targets.find((t) => t.numeral === voice.to)?.why;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} style={{ ...FIT, minWidth: 52, justifyContent: 'center', opacity: blocked ? 0.6 : undefined }}
          data-hint={voice.to
            ? `${voice.name} · in dimension ${voice.to}, through its instrument and effects${blocked ? ` · silent: ${blocked}` : ''}. Pick another dimension, or Off`
            : `${voice.name} · Off. Pick a dimension to hear it there`}>
          {voice.to ?? 'Off'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} className="dark orb-studio__portal-surface" style={{ minWidth: 180 }}>
        <DropdownMenuLabel style={{ fontSize: 11, opacity: 0.75 }}>{voice.name} plays in</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={voice.to ?? VOICE_OFF} onValueChange={pick}>
          {targets.map((t) => (
            <DropdownMenuRadioItem key={t.numeral} value={t.numeral} disabled={!!t.why && t.numeral !== voice.to} data-hint={t.why ?? undefined}>
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span>{t.numeral}</span>
                {t.why && <span style={{ fontSize: 11, opacity: 0.6 }}>{t.why}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuRadioItem value={VOICE_OFF}>Off</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every voice's route, a row each (its name, its menu): the drawer's tile. None for a one-voice model. */
export function LatentVoiceRoutes({ dimensionId, onPick, side = 'top', disabled = false }: {
  dimensionId: string | null | undefined;
  onPick: (changes: { voices: string }) => void;
  side?: 'top' | 'bottom';
  disabled?: boolean;
}) {
  const { voices, targets } = useVoices(dimensionId);
  if (voices.length < 2) return null;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
      {voices.map((voice) => (
        <span key={voice.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
          <span style={{ ...CUT, opacity: voice.to ? 1 : 0.55 }}>{voice.name}</span>
          <VoiceRoute voice={voice} voices={voices} targets={targets} onPick={onPick} side={side} disabled={disabled} />
        </span>
      ))}
    </span>
  );
}

/** The voices and their targets for a surface that draws each voice beside its route (the play surface). */
export { useVoices as useLatentVoices };
