// A local entry's id names a file on this machine and never leaves it: telemetry says "local".
import { describe, it, expect } from 'vitest';
import { redactLocalTrackId } from '../../src/platform-events/orbitersUsageEvents';
import { createLocalEntryId, isLocalEntryId, LOCAL_ID_REDACTED } from '../../src/local/localAudioIds';

describe('local ids in telemetry', () => {
  it('mints ids in the reserved namespace', () => {
    const id = createLocalEntryId();
    expect(id.startsWith('local:')).toBe(true);
    expect(isLocalEntryId(id)).toBe(true);
    expect(isLocalEntryId('track-123')).toBe(false);
    expect(isLocalEntryId(null)).toBe(false);
  });

  it('replaces a local track id with the constant and flags the source', () => {
    const out: Record<string, unknown> = redactLocalTrackId({ trackId: createLocalEntryId(), mode: 'play' });
    expect(out.trackId).toBe(LOCAL_ID_REDACTED);
    expect(out.localSource).toBe(true);
    expect(out.mode).toBe('play');
  });

  it('leaves a platform id alone', () => {
    const props = { trackId: 'abc123' };
    expect(redactLocalTrackId(props)).toBe(props);
  });
});
