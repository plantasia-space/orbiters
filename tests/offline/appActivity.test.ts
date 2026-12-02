import { describe, expect, it } from 'vitest';

import { isAppBusy, registerActivityProbe } from '../../src/offline/appActivity';

describe('appActivity', () => {
  it('is idle with no probes and busy while any probe says so', () => {
    expect(isAppBusy()).toBe(false);
    let playing = false;
    const unregister = registerActivityProbe(() => playing);
    expect(isAppBusy()).toBe(false);
    playing = true;
    expect(isAppBusy()).toBe(true);
    unregister();
    expect(isAppBusy()).toBe(false);
  });

  it('treats a probe that throws as not busy', () => {
    const unregister = registerActivityProbe(() => {
      throw new Error('gone');
    });
    expect(isAppBusy()).toBe(false);
    unregister();
  });
});
