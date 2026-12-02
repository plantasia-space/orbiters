// @vitest-environment jsdom
/**
 * Where a cue file actually lives.
 *
 * This exists because getting it wrong produces NO error. A cue that cannot load is deliberately
 * swallowed — every cue has a visible twin, so a missing sound must never cost the person
 * anything — which means a wrong URL shows up only as silence, and silence looks exactly like a
 * feature nobody switched on.
 *
 * It went wrong once already, by routing through the shared `resolveHerbariumAsset` helper: that
 * one puts everything under `assets/`, which is right for the artwork it was written for and wrong
 * here. Every cue asked for `/assets/cues/…`, got a 403, and the whole room layer was silent while
 * the website — which builds the same URL from its own base — worked perfectly.
 */
import { describe, it, expect, vi } from 'vitest';

const BASE = 'https://dev-herbarium.example/';

vi.mock('../../src/utils/cdnAssets', () => ({
  getHerbariumBase: () => BASE,
}));

const { cueUrl } = await import('../../src/room/roomCues');

describe('cueUrl', () => {
  it('puts a cue under /cues/<group>/, with no assets/ prefix', () => {
    expect(cueUrl('someone-left')).toBe('https://dev-herbarium.example/cues/room/someone-left.mp3');
    expect(cueUrl('someone-joined')).toBe(
      'https://dev-herbarium.example/cues/room/someone-joined.mp3'
    );
  });

  it('never emits an assets/ path', () => {
    // The specific regression. Stated separately from the exact-URL test so that a future change
    // to the base or the group cannot make this one pass by accident.
    for (const id of ['someone-joined', 'someone-left']) {
      expect(cueUrl(id)).not.toContain('/assets/');
    }
  });

  it('does not double the slash when the base already ends in one', () => {
    expect(cueUrl('someone-left')).not.toContain('//cues/');
  });

  it('returns empty for a cue this app does not own, rather than a plausible wrong URL', () => {
    // `match-found` is the website's. Inventing a room-group URL for it would 403 forever.
    expect(cueUrl('match-found')).toBe('');
    expect(cueUrl('nonsense')).toBe('');
  });
});
