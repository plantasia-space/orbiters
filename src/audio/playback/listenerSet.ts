/**
 * @file playback/listenerSet.ts
 * @description The subscriber list every playback sink keeps: callers add a listener and get an
 *              unsubscribe back, the sink notifies them, and a listener that throws — or rejects,
 *              when it is async — is logged rather than left to break the notify loop or surface
 *              as an unhandled rejection.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

export class PlaybackListenerSet {
  private readonly _listeners = new Set<Loose>();

  /** Prefixes the console line when a listener fails, e.g. `[StreamingPlayer] stop listener error`. */
  private readonly _errorLabel: string;

  constructor(errorLabel: string) {
    this._errorLabel = errorLabel;
  }

  /** Adds a listener and returns its unsubscribe. A non-function is ignored, with a no-op back. */
  add(listener: Loose): () => void {
    if (typeof listener !== 'function') {
      return () => {};
    }
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  remove(listener: Loose) {
    if (listener) {
      this._listeners.delete(listener);
    }
  }

  notify(payload: Loose = {}) {
    this._listeners.forEach((listener) => {
      try {
        const result = listener(payload);
        if (result && typeof result.then === 'function') {
          result.catch((error: Loose) => {
            console.error(this._errorLabel, error);
          });
        }
      } catch (error) {
        console.error(this._errorLabel, error);
      }
    });
  }

  clear() {
    this._listeners.clear();
  }
}
