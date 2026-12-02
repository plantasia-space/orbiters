// @vitest-environment jsdom
/**
 * What a room invitation is allowed to carry.
 *
 * A share link is built from the creator's own url, so every parameter they happen to be running
 * with is carried unless it is stripped. Most of that is about the room. One is not: the performance
 * preference is a statement about the sender's MACHINE, and in that mode there is no 3D at all — so
 * left on the link it hands whoever opens it a flat interface they never chose, on hardware that may
 * draw the world perfectly well.
 *
 * It does not even stop at that session. Resolving the preference WRITES the url's value to the
 * receiver's localStorage, so a single shared link would change their default from then on.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { buildRoomUrls } from '../../src/ui/react/studio/multiStage/StartRoomDialog';

function setLocation(search: string) {
  window.history.replaceState({}, '', `/orbiter${search}`);
}

beforeEach(() => {
  setLocation('');
});

describe('a room share link', () => {
  it('never carries the sender\'s performance preference', () => {
    setLocation('?collection=abc&performance=1');

    const { shareUrl, creatorUrl } = buildRoomUrls('room-1', 'grant-1');

    expect(new URL(shareUrl).searchParams.has('performance')).toBe(false);
    // The creator link is the same url plus `create=1`, so it needs the same strip.
    expect(new URL(creatorUrl).searchParams.has('performance')).toBe(false);
  });

  it('strips it however it was written', () => {
    setLocation('?collection=abc&performance=true');

    const { shareUrl } = buildRoomUrls('room-1', 'grant-1');

    expect(new URL(shareUrl).searchParams.has('performance')).toBe(false);
  });

  it('still carries the room and the grant, which are what the link is FOR', () => {
    setLocation('?collection=abc&performance=1');

    const { shareUrl } = buildRoomUrls('room-1', 'grant-1');

    const params = new URL(shareUrl).searchParams;
    expect(params.get('room')).toBe('room-1');
    expect(params.get('grant')).toBe('grant-1');
    expect(params.get('collection')).toBe('abc');
  });
});
