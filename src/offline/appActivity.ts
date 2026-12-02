/**
 * @file src/offline/appActivity.ts
 * @description Whether the page is doing something a code swap would interrupt.
 *
 * The one question the worker update path asks before it lets a new build take over: is audio
 * playing? Every audio engine on the page registers a probe here when it is made and removes it
 * when it is disposed, so the answer is the same for a single Orbiter, a collection and a room,
 * and the update path never has to know what kind of app it is on.
 */

const probes = new Set<() => boolean>();

/** Register a probe that says whether its owner is busy. Returns the unregister function. */
export function registerActivityProbe(probe: () => boolean): () => void {
  probes.add(probe);
  return () => {
    probes.delete(probe);
  };
}

/** True while any registered owner says it is busy. A probe that throws counts as not busy. */
export function isAppBusy(): boolean {
  for (const probe of probes) {
    try {
      if (probe() === true) return true;
    } catch {
      /* a broken probe must not hold an update back forever */
    }
  }
  return false;
}
