import { describe, expect, it } from 'vitest';
import {
  getWorldInteractionModeFromUrl,
  isDemoEditorFromUrl,
  isMultiStageBootFromUrl,
  resolveBootTargetFromUrl,
} from '../../src/utils/urlParams';
import { isStudioEnabled } from '../../src/ui/react/studio/session/studioMode';

const rosterParam = (voices: object[]): string =>
  `roster=${Buffer.from(JSON.stringify(voices), 'utf8').toString('base64')}`;

describe('edit mode is a single-orbiter surface', () => {
  it('stays available on a single-orbiter URL that names the Orbiter', () => {
    expect(getWorldInteractionModeFromUrl(new URLSearchParams('?mode=edit&orbiterId=o1'))).toBe('edit');
    expect(isStudioEnabled('?mode=edit&orbiterId=o1')).toBe(true);
    expect(isStudioEnabled('?mode=play')).toBe(false);
    expect(isStudioEnabled('')).toBe(false);
  });

  it.each([
    ['a collection', '?collection=abc123&mode=edit'],
    ['the user queue', '?queue=me&mode=edit'],
    ['an inline track list', '?tracks=t1,t2&mode=edit'],
    ['an inline roster', `?multi=1&${rosterParam([{ trackId: 't1' }])}&mode=edit`],
  ])('is ignored when the URL boots %s', (_label, search) => {
    expect(isMultiStageBootFromUrl(new URLSearchParams(search))).toBe(true);
    expect(getWorldInteractionModeFromUrl(new URLSearchParams(search))).toBe('play');
    expect(isStudioEnabled(search)).toBe(false);
  });

  it.each([
    ['a flag with no roster', '?multi=1&mode=edit&orbiterId=o1'],
    ['a roster that decodes to nothing usable', `?multi=1&${rosterParam([{ noTrack: 1 }])}&mode=edit&orbiterId=o1`],
    ['a roster without the multi flag', `?${rosterParam([{ trackId: 't1' }])}&mode=edit&orbiterId=o1`],
    ['an empty collection id', '?collection=&mode=edit&orbiterId=o1'],
    ['an empty track list', '?tracks=&mode=edit&orbiterId=o1'],
  ])('still edits on %s — that URL falls through to single-orbiter', (_label, search) => {
    expect(isMultiStageBootFromUrl(new URLSearchParams(search))).toBe(false);
    expect(resolveBootTargetFromUrl(new URLSearchParams(search)).kind).toBe('single');
    expect(isStudioEnabled(search)).toBe(true);
  });
});

describe('edit mode edits a named Orbiter', () => {
  // Only a named Orbiter can be checked for edit access before anything loads, so without one the
  // URL plays: no editor, no shell, nothing to refuse after the fact.
  it.each([
    ['a track and nothing else', '?graphics=mid&trackId=692b1d7990b46f1d8ef2f852&lang=en&audio=mid&mode=edit&studioV2'],
    ['nothing at all (the guest page)', '?mode=edit'],
    ['a blank Orbiter id', '?mode=edit&orbiterId=%20'],
  ])('plays when the URL names %s', (_label, search) => {
    expect(getWorldInteractionModeFromUrl(new URLSearchParams(search))).toBe('play');
    expect(isStudioEnabled(search)).toBe(false);
  });
});

describe('the editor demo', () => {
  it('is edit mode when asked for, with no Orbiter named', () => {
    const search = new URLSearchParams('?mode=edit&demo=1');
    expect(isDemoEditorFromUrl(search)).toBe(true);
    expect(getWorldInteractionModeFromUrl(search)).toBe('edit');
  });

  it('stays the demo whatever Orbiter the URL names', () => {
    expect(isDemoEditorFromUrl(new URLSearchParams('?mode=edit&demo=1&orbiterId=o1&trackId=t1'))).toBe(true);
  });

  it.each([
    ['play mode', '?demo=1'],
    ['an edit URL that does not ask for it', '?mode=edit&orbiterId=o1'],
    ['a collection boot', '?mode=edit&demo=1&collection=c1'],
  ])('is not the demo for %s', (_label, search) => {
    expect(isDemoEditorFromUrl(new URLSearchParams(search))).toBe(false);
  });
});

describe('the boot target the composition root dispatches on', () => {
  it.each([
    ['?queue=me', 'queue'],
    ['?tracks=t1,t2', 'queue'],
    ['?collection=abc123', 'collection'],
    [`?multi=1&${rosterParam([{ trackId: 't1' }])}`, 'multi'],
    ['', 'single'],
  ])('resolves %s to the %s branch', (search, kind) => {
    expect(resolveBootTargetFromUrl(new URLSearchParams(search)).kind).toBe(kind);
  });

  it('prefers the queue over a collection id, as the boot branches do', () => {
    const target = resolveBootTargetFromUrl(new URLSearchParams('?queue=me&collection=abc123'));
    expect(target.kind).toBe('queue');
    expect(target.queueTracks).toBeNull();
  });
});
