/**
 * @file src/ui/react/studio/release/ReleasePage.tsx
 * @description The Release step, one column in the platform Orbiter form's order: the cover and the
 * name with the description, who the Orbiter is shared with and who else can reach it, and the release itself. Every change
 * goes through the studio session's capabilities (`orbiter.rename`, `orbiter.describe`, `orbiter.setCover`,
 * `orbiter.setRoles`, `orbiter.setAccess`, `orbiter.release`), and the session saves them.
 *
 * Built from the same design-library pieces as the platform's Orbiter form: the cover
 * (`ImageUploader`: a picked file or an image drawn from our library always opens the cropper first;
 * the crop is uploaded and becomes the square cover) and the name with its generator
 * (`NameRegeneratorControls`), both drawing from the library source picked there, framed in a
 * `TwoCornerCard`; then the `SharingCard` (the card the platform shares worlds, collections and
 * Orbiters with, in its words) and the release button. What stops a release is the capability's
 * precheck (`releaseBlockers`); the page only words it and keeps the button off. A knob that drives
 * nothing is one: the page lists every one, by body, dimension and axis, so the author can map it.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Info } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Orchidea,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FourCornerCard,
  ImageUploader,
  Input,
  Label,
  NameRegeneratorControls,
  SharingCard,
  Textarea,
  TwoCornerCard,
  type ImageUploadContext,
  kingdomOptions,
  LicenceGuidance,
  LicenceRights,
  ReadinessChecklist,
  type ReadinessItem,
  type ReadinessNote,
} from 'plantasia.space-design/react';

import { getCurrentLanguage, getT } from '../../../../i18n/index';
import { BODY_LABEL } from '../../regions/BodySwitcher';
import type { LoadedOrbiterState } from '../session/loadedOrbiter';
import type { createOrbiterSaver } from '../session/orbiterRecord';
import { checkOrbiterName, drawLibraryCover, drawOrbiterName, fetchLicencesEnabled, searchPeople, uploadOrbiterCover, waitForCoverCheck } from '../session/orbiterApi';
import { flaggedKeys } from 'entangled-worlds-orbiters-shared/uploads';
import {
  DESCRIPTION_MAX_LENGTH,
  NAME_MAX_LENGTH,
  NAME_PATTERN,
  releaseBlockers,
  rackAsReleased,
  tidyDescription,
  type createStudioSession,
  type StudioDoc,
  type ReleaseBlocker,
} from '../session/studioSession';
import { listUnmappedKnobs, type UnmappedKnob } from '../rack/stageRack';
import { releasedBodies, type ReleaseDrops } from '../../../../rack/bodies';
import type { RackRecord } from '../../../../rack/types';

type Session = ReturnType<typeof createStudioSession>;
type Saver = ReturnType<typeof createOrbiterSaver>;

const tr = (key: string, defaultValue: string, vars?: Record<string, unknown>) =>
  getT()(`studio.release.${key}`, { defaultValue, ...vars }) as string;
/** The cover and name fields' words, as the platform's Orbiter form words them. */
const trField = (key: string, defaultValue: string, vars?: Record<string, unknown>) =>
  getT()(`studio.release.fields.${key}`, { defaultValue, ...vars }) as string;

/** The platform's minimum for a cover, in pixels on each side. */
const COVER_MIN_EDGE = 840;
const COVER_MAX_EDGE = 2048;
const NAME_CHECK_DEBOUNCE_MS = 350;
const NAME_RE = new RegExp(NAME_PATTERN);

const SOURCE_FALLBACK = { plantae: 'Plantae', fungi: 'Fungi', animalia: 'Animalia' } as const;

/** The library's kingdom list, in this Studio's words. */
const sourceOptions = () => kingdomOptions((value) => trField(`sources.${value}`, SOURCE_FALLBACK[value]));

/** The cropper's labels, as the platform's image uploader words them. */
function cropperLabels() {
  return {
    title: trField('cropper.title', 'Crop image'),
    apply: trField('cropper.apply', 'Apply crop'),
    cancel: trField('cropper.cancel', 'Cancel'),
    reset: trField('cropper.reset', 'Reset'),
    zoom: trField('cropper.zoom', 'Zoom'),
    rotate: trField('cropper.rotate', 'Rotate'),
    regenerate: trField('cropper.regenerate', 'Regenerate'),
    flipLabel: trField('cropper.flipLabel', 'Flip'),
    flipHorizontal: trField('cropper.flipHorizontal', 'Flip horizontal'),
    flipVertical: trField('cropper.flipVertical', 'Flip vertical'),
    mirrorLabel: trField('cropper.mirrorLabel', 'Mirror'),
    mirrorModeImage: trField('cropper.mirrorModeImage', 'Mode: image space'),
    mirrorModeViewport: trField('cropper.mirrorModeViewport', 'Mode: viewport space'),
    toggleMirrorSpace: trField('cropper.toggleMirrorSpace', 'Toggle mirror space'),
    mirrorVert: trField('cropper.mirrorVert', 'Mirror vertically'),
    mirrorHoriz: trField('cropper.mirrorHoriz', 'Mirror horizontally'),
    mirrorDiagRight: trField('cropper.mirrorDiagRight', 'Mirror 45 degrees up-right'),
    mirrorDiagLeft: trField('cropper.mirrorDiagLeft', 'Mirror 45 degrees up-left'),
    sourceLabel: trField('cropper.sourceLabel', 'Image source'),
    regenerateFailed: trField('cropper.regenerateFailed', 'Regenerate failed. Please try again.'),
    regenerateEmpty: trField('cropper.regenerateEmpty', 'No image returned from regenerate.'),
    regenerateLoadFailed: trField('cropper.regenerateLoadFailed', 'Failed to load new image. Please try again.'),
    applyFailed: trField('cropper.applyFailed', 'Could not save this crop. Please try again, or pick another image.'),
    imageLoadFailed: trField('cropper.imageLoadFailed', 'Could not load this image.'),
  };
}

/** The uploader's labels, as the platform's image uploader words them; the rest are the library's. */
function uploaderLabels() {
  return {
    uploading: trField('uploader.uploading', 'Uploading...'),
    regenerating: trField('uploader.regenerating', 'Regenerating...'),
    regenerate: trField('uploader.regenerateImage', 'Regenerate image'),
    stopRegeneration: trField('uploader.stopRegeneration', 'Stop regeneration'),
    remove: trField('uploader.removeImage', 'Remove image'),
    imageAlt: 'orbiter square image',
    fileTooLarge: trField('uploader.fileTooLarge', 'File is larger than {maxMb} MB'),
  };
}

type NameCheck = { state: 'idle' | 'checking' | 'available' } | { state: 'unavailable'; reason: string };

/**
 * Whether `name` may be used, checked with the API a moment after typing stops. The API leaves this
 * Orbiter out of the lookup, so its own name always reads as free; only the name it opened with is
 * skipped, to spare a request.
 */
function useNameCheck(name: string, openedName: string, orbiterId: string | null): NameCheck {
  const [check, setCheck] = useState<NameCheck>({ state: 'idle' });
  useEffect(() => {
    const trimmed = name.trim();
    if (!orbiterId || !trimmed || trimmed === openedName || !NAME_RE.test(trimmed)) {
      setCheck({ state: 'idle' });
      return undefined;
    }
    setCheck({ state: 'checking' });
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      checkOrbiterName(trimmed, { excludeId: orbiterId, signal: ctrl.signal })
        .then(({ available, reason }: { available: boolean; reason: string | null }) =>
          setCheck(available ? { state: 'available' } : { state: 'unavailable', reason: reason ?? 'taken' }),
        )
        .catch(() => {
          if (!ctrl.signal.aborted) setCheck({ state: 'idle' });
        });
    }, NAME_CHECK_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [name, openedName, orbiterId]);
  return check;
}

function NameField({
  session,
  orbiterId,
  openedName,
  disabled,
  portal,
}: FieldProps & { orbiterId: string | null; openedName: string }) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const [drawing, setDrawing] = useState<AbortController | null>(null);
  const id = useId();
  const [value, setValue] = useState(doc.name);
  // Follow outside changes (undo/redo, the Orbiter loading) while the field is not being edited.
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(doc.name);
  }, [doc.name]);

  const trimmed = value.trim();
  const badChars = !NAME_RE.test(trimmed);
  const check = useNameCheck(value, openedName, orbiterId);
  // Left the field while the name was still being checked: write it once the check says it is free.
  const pendingCommit = useRef(false);

  const commit = () => {
    editing.current = false;
    // An invalid or taken name stays in the field, with its reason, and is never written to the
    // document.
    if (badChars || !trimmed || check.state === 'unavailable') return;
    if (check.state === 'checking') {
      pendingCommit.current = true;
      return;
    }
    if (trimmed !== doc.name) session.rename(trimmed);
    else setValue(doc.name);
  };

  useEffect(() => {
    if (!pendingCommit.current || check.state === 'checking') return;
    pendingCommit.current = false;
    if (check.state === 'available' && !editing.current && trimmed !== doc.name) session.rename(trimmed);
  }, [check.state, trimmed, doc.name, session]);

  // The same feedback as the platform's Orbiter form: nothing until there is something to say.
  let hint: string | null = null;
  let invalid = false;
  if (!trimmed && value !== doc.name) {
    hint = trField('nameRequired', 'An Orbiter needs a name.');
    invalid = true;
  } else if (badChars) {
    hint = trField('nameChars', 'Use letters, numbers, spaces, hyphens or underscores.');
    invalid = true;
  } else if (check.state === 'checking') {
    hint = trField('nameChecking', 'Checking availability…');
  } else if (check.state === 'available') {
    hint = trField('nameAvailable', 'Name is available');
  } else if (check.state === 'unavailable') {
    hint =
      check.reason === 'protected'
        ? trField('nameProtected', 'This orbiter name is protected and cannot be used.')
        : trField('nameTaken', 'Name is not available');
    invalid = true;
  }

  const drawName = async () => {
    if (drawing) return;
    const ctrl = new AbortController();
    setDrawing(ctrl);
    try {
      const name = await drawOrbiterName(view.librarySource, {
        lang: navigator.language,
        maxLength: NAME_MAX_LENGTH,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      editing.current = false;
      setValue(name);
      session.rename(name);
    } catch {
      /* a stopped or failed draw leaves the name as it was */
    } finally {
      setDrawing((current) => (current === ctrl ? null : current));
    }
  };

  return (
    <section className="orb-studio__section">
      <NameRegeneratorControls
        options={sourceOptions()}
        selectedValue={view.librarySource}
        onSelect={session.setLibrarySource}
        isRegenerating={Boolean(drawing)}
        onRegenerate={() => void drawName()}
        onStop={() => {
          drawing?.abort();
          setDrawing(null);
        }}
        disabled={disabled}
        container={portal}
        labels={{
          regenerate: trField('regenerateName', 'Regenerate name'),
          stop: trField('stopName', 'Stop'),
          source: trField('source', 'Source'),
        }}
      />
      <Label htmlFor={id}>{trField('name', 'Orbiter Name')} *</Label>
      <Input
        id={id}
        value={value}
        maxLength={NAME_MAX_LENGTH}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        placeholder={trField('namePlaceholder', 'Enter an orbiter name (max {{max}} chars)', { max: NAME_MAX_LENGTH })}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          // Still focused, so still editing: just put the saved name back.
          if (e.key === 'Escape') setValue(doc.name);
        }}
      />
      {hint && (
        <p className="orb-studio__hint" data-invalid={invalid ? '' : undefined} role={invalid ? 'alert' : undefined}>
          {hint}
        </p>
      )}
    </section>
  );
}

/**
 * What the author says about the Orbiter, or how to play it; the Orbiter's card on the site shows it.
 */
function DescriptionField({ session, disabled }: Pick<FieldProps, 'session' | 'disabled'>) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const id = useId();
  const [value, setValue] = useState(doc.description);
  // Follow outside changes (undo/redo, the Orbiter loading) while the field is not being edited. A
  // field turned off under the cursor gets no blur, so its edit ends here.
  const editing = useRef(false);
  // Written as it is typed, so autosave keeps it, and tidied when the field is left: one undo step
  // for the whole edit.
  const write = (text: string, mode: 'preview' | 'commit') => {
    try {
      session.describe(text, mode);
    } catch {
      /* refused (no right to edit): the field shows what is stored */
    }
  };
  useEffect(() => {
    if (disabled && editing.current) {
      editing.current = false;
      // What was typed is already in the document: this only ends the edit's undo step.
      write(session.docStore.getSnapshot().doc.description, 'commit');
    }
    if (!editing.current) setValue(doc.description);
    // `write` is this render's; it only calls the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, doc.description, session]);
  const commit = () => {
    editing.current = false;
    // As the document keeps it, and cut to length: a stored description longer than the limit must
    // not stop the field.
    write(tidyDescription(value).trim().slice(0, DESCRIPTION_MAX_LENGTH).trim(), 'commit');
    setValue(session.docStore.getSnapshot().doc.description);
  };

  return (
    <section className="orb-studio__section">
      <Label htmlFor={id}>{trField('description', 'Description')}</Label>
      <Textarea
        id={id}
        value={value}
        rows={4}
        maxLength={DESCRIPTION_MAX_LENGTH}
        disabled={disabled}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(e) => {
          // Typing is editing even when no focus event came (a field turned back on under the cursor).
          editing.current = true;
          setValue(e.target.value);
          write(e.target.value.slice(0, DESCRIPTION_MAX_LENGTH), 'preview');
        }}
        onBlur={commit}
      />
      <p className="orb-studio__hint">
        {value.length} / {DESCRIPTION_MAX_LENGTH}
      </p>
    </section>
  );
}

interface FieldProps {
  session: Session;
  disabled: boolean;
  /** The themed page element; dialogs and popovers portal here to wear the Studio's chrome theme. */
  portal: HTMLElement | null;
}

function CoverField({ session, saver, disabled, portal }: FieldProps & { saver: Saver | null }) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  // An upload belongs to the Orbiter it started on: a late answer for a saver that is no longer
  // current is dropped (the uploader itself aborts when it unmounts).
  const currentSaver = useRef(saver);
  currentSaver.current = saver;

  // What the safety check flagged in the last upload (it was not kept), else null.
  const [refused, setRefused] = useState<string[] | null>(null);
  // The latest upload: a late refusal of an older one must not undo it.
  const latestKey = useRef<string | null>(null);

  const upload = async (file: File, { onProgress, signal }: ImageUploadContext) => {
    if (!saver) throw new Error('No Orbiter to upload to');
    const previous = session.docStore.getSnapshot().doc.cover ?? null;
    setRefused(null);
    const { key, previewUrl, checkPending } = await uploadOrbiterCover(saver.orbiterId, file, { onProgress, signal });
    latestKey.current = key;
    if (checkPending) {
      // The person sees their cover at once; a refusal (1–3 s later) puts the previous one back.
      void waitForCoverCheck(saver.orbiterId, key).then((outcome) => {
        if (outcome.status !== 'refused' || currentSaver.current !== saver || latestKey.current !== key) return;
        if (previous) saver.noteCoverStored(previous.entry);
        session.setCover(previous);
        setRefused(outcome.categories);
      });
    }
    // The upload stored it on the Orbiter whatever happens next; tell that Orbiter's saver.
    const entry = { original: key };
    saver.noteCoverStored(entry);
    if (signal.aborted || currentSaver.current !== saver) return;
    const url = previewUrl ?? URL.createObjectURL(file);
    // The session only records it (and its undo).
    session.setCover({ entry, url });
    return { url };
  };

  return (
    <section className="orb-studio__section">
      <div className="orb-studio__cover">
        <ImageUploader
          value={doc.cover?.url ?? null}
          upload={upload}
          onRemove={() => session.setCover(null)}
          onRegenerate={async ({ kingdom }) => {
            const { url, reference } = await drawLibraryCover(kingdom || view.librarySource);
            return { url, reference, fileName: 'cover.webp' };
          }}
          kingdomOptions={sourceOptions()}
          kingdom={view.librarySource}
          onKingdomChange={session.setLibrarySource}
          aspect={1}
          frameShape="hexagon"
          // The cover fills the card, so the controls sit in the hexagon's empty top-right corner
          // rather than beside it (where the platform's wider form has room for them).
          controlsPlacement="inside"
          minWidth={COVER_MIN_EDGE}
          minHeight={COVER_MIN_EDGE}
          maxOutputEdge={COVER_MAX_EDGE}
          outputMimeType="image/webp"
          outputQuality={0.9}
          fileName="cover.webp"
          disabled={disabled}
          container={portal}
          placeholder={{
            title: trField('coverPlaceholderTitle', 'Drop or choose an image'),
            subtitle: trField('coverPlaceholderSubtitle', 'PNG, JPG or WEBP · minimum {{min}}×{{min}}px', { min: COVER_MIN_EDGE }),
          }}
          labels={uploaderLabels()}
          cropperLabels={cropperLabels()}
        />
        {refused && (
          <Alert variant="destructive">
            <AlertTitle>{tr('pictureRefused.title', "This picture wasn't kept.")}</AlertTitle>
            <AlertDescription>
              {tr('pictureRefused.flaggedFor', 'It was flagged for {{categories}}.', {
                categories: flaggedKeys(refused).map((k) => tr(`pictureRefused.flagged.${k}`, k)).join(', '),
              })}{' '}
              {tr('pictureRefused.mistake', 'Think this is a mistake? Write to support@plantasia.space.')}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </section>
  );
}

const SHARING_DOCS = 'https://docs.plantasia.space/{{lang}}/docs/plantasia-space/sharing';

/** The sharing card's words, as the platform's collaboration card words them. */
function sharingLabels() {
  const s = (key: string, fallback: string) => tr(`sharing.${key}`, fallback);
  return {
    title: s('collaboration', 'Collaboration'),
    addPeople: s('addXplorers', 'Add xPlorers'),
    rolesReadOnly: s('rolesReadOnly', 'Only the owner and editors can change who works on this.'),
    searchPlaceholder: s('searchPlaceholder', 'Search xPlorers...'),
    searching: s('searching', 'Searching...'),
    noPeople: s('noResults', 'No xPlorers found'),
    suggested: s('suggested', 'Suggested xPlorers'),
    results: s('searchResults', 'Search Results'),
    headings: {
      viewer: s('viewersHeading', 'Viewers'),
      publisher: s('publishersHeading', 'Publishers'),
      editor: s('editorsHeading', 'Editors'),
    },
    remove: s('removeCollaborator', 'Remove collaborator'),
    generalAccess: s('generalAccess', 'General Access'),
    accessOwnerOnly: s('generalAccessOwnerOnly', 'Only the owner can change who can reach this.'),
    access: s('accessLabel', 'Access'),
    restricted: s('accessRestricted', 'Restricted'),
    anyone: s('accessAnyone', 'Anyone with the link'),
    role: s('roleLabel', 'Role'),
    roles: {
      viewer: s('roles.viewer', 'Viewer'),
      publisher: s('roles.publisher', 'Publisher'),
      editor: s('roles.editor', 'Editor'),
    },
  };
}

function SharingRules({ container }: { container: HTMLElement | null }) {
  const title = tr('sharing.sharingRuleTitle', 'Public audio can use private or shared Worlds, Orbiters, and Collections.');
  const lang = String(getCurrentLanguage() || '').toLowerCase().startsWith('es') ? 'es' : 'en';
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="orb-studio__icon-button"
          aria-label={title}
          title={title}
        >
          <Info aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent className="dark orb-studio__portal-surface" container={container}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="orb-studio__release-rules">
          <p>{tr('sharing.sharingRuleSubtitle', 'Audio visibility is the main rule for sharing.')}</p>
          <a
            href={SHARING_DOCS.replace('{{lang}}', lang)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {tr('sharing.sharingGuideLink', 'Learn more about sharing rules')}
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const blockerText = (blocker: ReleaseBlocker) => {
  if (blocker === 'name') return tr('blocked.name', 'Give the Orbiter a name above before releasing.');
  if (blocker === 'cover') return tr('blocked.cover', 'Give the Orbiter a cover above before its first release.');
  if (blocker === 'trackPlace') return tr('blocked.trackPlace', 'Only World dimension I holds the Audio player: remove it from II or III in Instrument.');
  if (blocker === 'firstInstrument') return tr('blocked.firstInstrument', 'World I needs an instrument: add one in Instrument.');
  if (blocker === 'audioPlace') return tr('blocked.audioPlace', 'This Orbiter plays Audio, so World II and III take effects only: remove their instruments in Instrument.');
  if (blocker === 'rack') return tr('blocked.rack', 'The rack is not ready to release yet: check its modules in Instrument.');
  if (blocker === 'unmapped') return tr('blocked.unmapped', 'Map the X, Y and Z knobs of every dimension that is on before releasing:');
  return tr('blocked.permission', 'Only the owner and publishers can release this Orbiter.');
};

/**
 * Every check a release passes, as the platform's audio form lists its own: a named cell each, ticked
 * or crossed. The three rack rules are one cell; what to do about a failing one is said under the grid.
 * A cover is checked only before the first release (an Orbiter released before covers keeps going).
 */
function readinessItems(blockers: readonly ReleaseBlocker[], { released, hasCover }: { released: boolean; hasCover: boolean }): ReadinessItem[] {
  const status = (...failing: ReleaseBlocker[]): ReadinessItem['status'] => (failing.some((b) => blockers.includes(b)) ? 'incomplete' : 'complete');
  return [
    { key: 'name', label: tr('check.name', 'Name'), status: status('name') },
    ...(released && !hasCover ? [] : [{ key: 'cover', label: tr('check.cover', 'Cover'), status: status('cover') }]),
    { key: 'instrument', label: tr('check.instrument', 'Instrument'), status: status('firstInstrument') },
    { key: 'rack', label: tr('check.rack', 'Rack rules'), status: status('trackPlace', 'audioPlace', 'rack') },
    { key: 'knobs', label: tr('check.knobs', 'Knobs mapped'), status: status('unmapped') },
    { key: 'permission', label: tr('check.permission', 'Permission'), status: status('permission') },
  ];
}

/**
 * What Orchidea is asked when the person picks "Fix with Orchidea": the checks still missing, as the
 * checklist says them, put in its input box unsent so the person can change it first.
 */
function orchideaPrompt(notes: readonly ReadinessNote[]): string {
  const lines = notes
    // Only what Orchidea can change: not what the release leaves out, not who may release.
    .filter((note) => note.key !== 'without' && note.key !== 'permission')
    .flatMap((note) => [`- ${note.text}`, ...(note.items ?? []).map((item) => `  - ${item}`), ...(note.footnote ? [`  ${note.footnote}`] : [])]);
  return [tr('orchidea.prompt', 'Help me get this Orbiter ready to release. Still missing:'), ...lines].join('\n');
}

/**
 * The lines under the checklist, in the order to fix them: what to do about each failing check (the
 * knobs still to map, one per dimension), then what the release leaves out.
 */
function readinessNotes(blockers: readonly ReleaseBlocker[], unmappedKnobs: readonly UnmappedKnob[], without: string | null): ReadinessNote[] {
  const offable = [...new Set(unmappedKnobs.filter((k) => k.dimensionId !== 'I').map((k) => `${BODY_LABEL[k.body]()} ${k.dimensionId}`))];
  const notes: ReadinessNote[] = blockers.map((b) => (b === 'unmapped'
    ? {
        key: b,
        text: blockerText(b),
        items: unmappedLines(unmappedKnobs),
        // Dimension I is always on; a II or III with unmapped knobs can be turned off instead.
        ...(offable.length ? { footnote: tr('unmapped.turnOff', 'Or turn {{dimensions}} off: a dimension that is off needs no mapped knobs.', { dimensions: offable.join(', ') }) } : {}),
      }
    : { key: b, text: blockerText(b) }));
  return without ? [...notes, { key: 'without', text: without }] : notes;
}

/** The knobs that drive nothing, a line per dimension: "Star, dimension I · knobs X, Y". */
function unmappedLines(knobs: readonly UnmappedKnob[]): string[] {
  const lines = new Map<string, string[]>();
  for (const { body, dimensionId, axis } of knobs) {
    const where = tr('unmapped.where', '{{body}}, dimension {{dimension}}', { body: BODY_LABEL[body](), dimension: dimensionId });
    lines.set(where, [...(lines.get(where) ?? []), axis.toUpperCase()]);
  }
  return [...lines].map(([where, axes]) => `${where} · ${tr('unmapped.knobs', 'knobs {{axes}}', { axes: axes.join(', ') })}`);
}

/** What the release leaves out, empty: "Released without: Moon · Star II". Null when nothing. */
function withoutLine({ bodies, dimensions }: ReleaseDrops): string | null {
  const parts = [
    ...bodies.map((body) => BODY_LABEL[body]()),
    ...dimensions.map(({ body, dimensionId }) => `${BODY_LABEL[body]()} ${dimensionId}`),
  ];
  return parts.length ? tr('without', 'Released without (empty): {{parts}}', { parts: parts.join(' · ') }) : null;
}

/** The plan has no room for another Orbiter, as the platform's Orbiter form words it. */
export const limitReachedText = () => tr('limitReached', 'Orbiter creation limit reached for your plan.');

/** A failed release, in the words the name field or the platform's form already use; null when there are none. */
function releaseErrorText(code: string): string | null {
  if (code === 'name:taken') return trField('nameTaken', 'Name is not available');
  if (code === 'name:protected') return trField('nameProtected', 'This orbiter name is protected and cannot be used.');
  if (code === 'name:empty' || code === 'orbiterNameRequiredForFinalize') return blockerText('name');
  if (code === 'orbiterCoverRequiredForFinalize') return blockerText('cover');
  if (code === 'notAuthorized') return blockerText('permission');
  if (code === 'session:unreadable') return tr('sessionUnreadable', 'This Orbiter\'s saved sound or look cannot be read here, so changes to them are not saved.');
  if (code === 'orbiterLimitReached') return limitReachedText();
  if (code === 'rackRecordRequired' || code === 'sessionSchemaVersionRequired') return tr('rackRecordRequired', 'This Orbiter has no saved sound to release yet. Add a module, let it save, then release.');
  return null;
}

/**
 * @param onAskOrchidea opens Orchidea with a request in its input box; only where this person may use
 * it here (the Studio leaves it out otherwise).
 */
/** Licensing & Rights, the box every kind of work shares: the one choice is Noncommercial. */
function LicenceField({ session, licence, disabled, portal }: { session: Session; licence: StudioDoc['licence']; disabled: boolean; portal: HTMLElement | null }) {
  const lang = getCurrentLanguage();
  const tl = (key: string, defaultValue: string) => tr(`licence.${key}`, defaultValue);
  const labels = useMemo(
    () => ({
      title: tl('title', 'Licensing & Rights'),
      currentLicence: tl('current', 'Current license:'),
      noncommercial: tl('noncommercial', 'Noncommercial'),
      noncommercialDesc: tl(
        'noncommercialDesc',
        'Allow others to copy, distribute, display and perform your work and derivative works based upon it but for noncommercial purposes only.',
      ),
      locked: tl('locked', 'A part this work uses is CC BY-NC, so this work is too.'),
    }),
    [lang], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const guidance = useMemo(
    () => ({
      dialogTitle: tl('guide.title', 'Licensing & rights'),
      dialogDescription: tl('guide.description', 'How Creative Commons licensing works on Plantasia Space.'),
      attribution: tl('guide.attribution', 'Attribution'),
      attributionIncluded: tl('guide.attributionIncluded', 'Every Creative Commons license includes attribution — anyone using your work must credit you.'),
      attributionDesc: tl('guide.attributionDesc', 'Others may copy, distribute, display and perform your Orbiter, but must always credit you as its author.'),
      defaultTitle: tl('guide.defaultTitle', 'The default: CC BY'),
      defaultDesc: tl(
        'guide.defaultDesc',
        'Your Orbiter is released under CC BY: others may use, remix and share its settings and patches — including commercially — as long as they credit you. The only setting you can change is the Noncommercial switch.',
      ),
      noncommercial: tl('noncommercial', 'Noncommercial'),
      noncommercialOptionDesc: tl(
        'guide.noncommercialOptionDesc',
        'Optional: turn on the Noncommercial switch to release under CC BY-NC — your Orbiter may then only be used for noncommercial purposes.',
      ),
      infoNote: tl(
        'guide.infoNote',
        'You keep your copyright. The licence covers the Orbiter\'s settings and patches; sound someone records with it is their own, licensed when they release it.',
      ),
    }),
    [lang], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <LicenceRights
      className="orb-studio__card"
      noncommercial={licence?.noncommercial ?? false}
      onNoncommercialChange={(noncommercial) => session.setLicence({ noncommercial })}
      disabled={disabled}
      help={<LicenceGuidance labels={guidance} container={portal} />}
      labels={labels}
    />
  );
}

export function ReleasePage({ session, record, onAskOrchidea }: { session: Session; record: LoadedOrbiterState; onAskOrchidea?: (prompt: string) => void }) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const saver = record.status === 'ready' ? record.saver : null;
  // Rebuilt when the language changes (the shell re-renders on it), not on every edit.
  const lang = getCurrentLanguage();
  const labels = useMemo(() => sharingLabels(), [lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const errorText = view.releaseError ? releaseErrorText(view.releaseError) : null;

  const blockers = saver ? releaseBlockers(doc, view) : [];
  const releasing = view.release === 'releasing';
  const unmappedKnobs = blockers.includes('unmapped') ? listUnmappedKnobs(rackAsReleased(doc.rack)) : [];
  const without = doc.rack ? withoutLine(releasedBodies(doc.rack as RackRecord).dropped) : null;
  const [licencesOn, setLicencesOn] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchLicencesEnabled().then((on) => alive && setLicencesOn(on));
    return () => {
      alive = false;
    };
  }, []);
  const mayLicence = !!saver && view.permissions.canManageGeneralAccess;
  const release = () => {
    // The box shows CC BY until the owner turns Noncommercial on: releasing gives that licence.
    if (licencesOn && mayLicence && !doc.licence) session.setLicence({ noncommercial: false });
    void session.release().catch(() => {});
  };
  const notes = readinessNotes(blockers, unmappedKnobs, without);

  return (
    <div ref={setPortal} className="orb-studio__stack">
      {record.status !== 'ready' && (
        <Alert variant={record.status === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>
            {record.status === 'loading'
              ? tr('loading', 'Loading the Orbiter…')
              : record.status === 'error'
                ? tr('loadFailed', 'This Orbiter could not be loaded, so it cannot be released here.')
                : tr('noOrbiter', 'Open a saved Orbiter to release it.')}
          </AlertDescription>
        </Alert>
      )}

      {/* Framed as the platform's Orbiter form frames them: the cover with the name. */}
      <TwoCornerCard className="orb-studio__card" color="var(--color-border-2)">
        <CoverField session={session} saver={saver} disabled={!saver} portal={portal} />
        <NameField
          session={session}
          orbiterId={saver?.orbiterId ?? null}
          openedName={saver?.initialDoc.name ?? ''}
          disabled={!saver}
          portal={portal}
        />
        <DescriptionField session={session} disabled={!saver} />
      </TwoCornerCard>

      <SharingCard
        roster={doc.roster}
        onRosterChange={session.setRoster}
        access={doc.access}
        onAccessChange={session.setAccess}
        canManageRoles={view.permissions.canManageRoles}
        canManageGeneralAccess={view.permissions.canManageGeneralAccess}
        ownerId={view.ownerId}
        searchPeople={searchPeople}
        people={view.people}
        onPersonPicked={session.rememberPerson}
        headerAction={<SharingRules container={portal} />}
        container={portal}
        labels={labels}
      />

      {licencesOn && <LicenceField session={session} licence={doc.licence} disabled={!mayLicence} portal={portal} />}

      <div className="orb-studio__release-actions">
        {view.release === 'failed' && view.releaseError && (
          <Alert variant="destructive">
            <AlertTitle>{tr('failed', 'The Orbiter could not be released.')}</AlertTitle>
            {errorText && <AlertDescription>{errorText}</AlertDescription>}
          </Alert>
        )}
        {saver && (
          <ReadinessChecklist
            title={tr('readiness', 'Orbiter Readiness')}
            completeLabel={tr('complete', 'Complete')}
            items={readinessItems(blockers, { released: view.released, hasCover: !!doc.cover })}
            notes={notes}
            action={onAskOrchidea && blockers.some((b) => b !== 'permission') ? (
              <Button variant="outline" size="sm" onClick={() => onAskOrchidea(orchideaPrompt(notes))}>
                <Orchidea mood="still" size={16} />
                {tr('orchidea.fix', 'Fix with Orchidea')}
              </Button>
            ) : undefined}
          />
        )}
        <FourCornerCard className="orb-studio__card" cornerColors={['var(--color-border-2)']}>
          <Button
            className="orb-studio__release-button"
            data-tutorial="orbiter-release"
            size="lg"
            onClick={release}
            disabled={!saver || blockers.length > 0 || releasing}
            aria-busy={releasing}
          >
            {view.released ? tr('releaseChanges', 'Release Changes') : tr('releaseOrbiter', 'Release Orbiter')}
          </Button>
        </FourCornerCard>
      </div>

    </div>
  );
}
