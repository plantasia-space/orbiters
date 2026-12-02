// @vitest-environment jsdom
/**
 * `buildInfoTags` — the clean `{label, value}` row form of the track /
 * entangled-world / orbiter metadata the React Info panel renders, keyed by the React info-menu value.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { buildInfoTags } from '../../../src/api/dataManager/placeholders';
import { initI18n } from '../../../src/i18n/index';

describe('buildInfoTags', () => {
  // Row labels now come from i18n. Initialise i18next (defaults to English here) so the
  // labels resolve to their en.json values, which this suite asserts.
  beforeAll(async () => {
    await initI18n();
  });

  it('returns rows keyed by the three static info modes', () => {
    const tags = buildInfoTags(null, null, null);
    expect(Object.keys(tags).sort()).toEqual(['entangled-world', 'orbiter', 'track']);
    for (const mode of ['track', 'entangled-world', 'orbiter'] as const) {
      expect(Array.isArray(tags[mode])).toBe(true);
      for (const row of tags[mode]) {
        expect(typeof row.label).toBe('string');
        expect(row).toHaveProperty('value');
      }
    }
  });

  it('keeps no row for a field nothing answered', () => {
    // A label beside a dash spends a row to say nothing, and reads as "we looked this up and it is
    // empty" when the truth is usually that this kind of entry never carries the field. A local
    // file has no owner, no licence and no release date; with nothing at all, no rows.
    const tags = buildInfoTags(null, null, null);
    for (const mode of ['track', 'entangled-world', 'orbiter'] as const) {
      expect(tags[mode]).toEqual([]);
    }
  });

  it('keeps the rows that DO have an answer, and only those', () => {
    const track = { trackName: 'bwv1054 andante dub', artists: [{ displayName: 'Bruna' }] };
    const labels = buildInfoTags(track, null, null).track.map((r) => r.label);

    expect(labels).toEqual(['Track', 'Artists']);
    // Owner, rights and release date went unanswered, so they are absent rather than dashed.
    expect(labels).not.toContain('Release date');
  });

  it('surfaces real track + orbiter values when present', () => {
    const track = { trackName: 'bwv1054 andante dub' };
    const orbiter = { orbiterName: 'Test Orbiter' };
    const tags = buildInfoTags(track, orbiter, null);

    const trackRow = tags.track.find((r) => r.label === 'Track');
    const orbiterRow = tags.orbiter.find((r) => r.label === 'Orbiter');
    expect(trackRow!.value).toBe('bwv1054 andante dub');
    expect(orbiterRow!.value).toBe('Test Orbiter');
  });
});

// The rows most likely to be wrongly dropped now that a dash removes the row entirely: values that
// look absent to a naive check but are real answers.
describe('values that must not be mistaken for missing', () => {
  it('keeps an artist given as a plain string', () => {
    // The normalizer passes `metadata.artists` through untouched and wraps a single
    // `metadata.artist` without reshaping it, so both forms reach here.
    const fromArray = buildInfoTags({ metadata: { artists: ['Alice', 'Bob'] } }, null, null).track;
    expect(fromArray.find((r) => r.label === 'Artists')!.value).toBe('Alice, Bob');
  });

  it('keeps "all rights reserved", which carries no CC flags but is a licence', () => {
    const rows = buildInfoTags({ metadata: { licenseDetails: { type: 'all-rights-reserved' } } }, null, null).track;
    expect(rows.find((r) => r.label === 'Rights')!.value).toBe('All rights reserved');
  });

  it('keeps a count of zero, which is an answer', () => {
    const world = { metadata: { step_two: { entangled_world_preview: { moons: { count: 0 } } } } };
    const rows = buildInfoTags(null, null, world)['entangled-world'];
    expect(rows.find((r) => r.label === 'Moons')!.value).toBe('0');
  });
});
