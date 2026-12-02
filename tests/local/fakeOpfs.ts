// A private file system small enough to reason about: enough of OPFS for the byte vault, and
// nothing else. Node has none, and the vault's whole job is the lifecycle of files in one — so the
// alternative to a fake here is not testing that a removed entry takes its bytes with it.
import { vi } from 'vitest';

/** The fake's whole state, and the switches a test breaks it with. */
export interface FakeOpfsStore {
  files: Map<string, Uint8Array>;
  failWrites: boolean;
  failMidWrite: number;
  failDeletes: boolean;
}

class FakeFileHandle {
  kind = 'file';
  name: string;
  store: FakeOpfsStore;
  constructor(name: string, store: FakeOpfsStore) {
    this.name = name;
    this.store = store;
  }

  async getFile() {
    const bytes = this.store.files.get(this.name) ?? new Uint8Array(0);
    const file = new Blob([bytes as Uint8Array<ArrayBuffer>]);
    // A real handle answers with a File; the vault only reads `.size` and passes it on as a Blob.
    Object.defineProperty(file, 'name', { value: this.name });
    return file;
  }

  async createWritable() {
    if (this.store.failWrites) throw new Error('write refused');
    const chunks: Uint8Array[] = [];
    const store = this.store;
    const name = this.name;
    return {
      async write(chunk: ArrayBuffer) {
        if (store.failMidWrite && chunks.length >= store.failMidWrite) {
          throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        }
        chunks.push(new Uint8Array(chunk));
      },
      async close() {
        const total = chunks.reduce((sum, c) => sum + c.length, 0);
        const merged = new Uint8Array(total);
        let at = 0;
        for (const chunk of chunks) {
          merged.set(chunk, at);
          at += chunk.length;
        }
        store.files.set(name, merged);
      },
      async abort() {
        chunks.length = 0;
      },
    };
  }
}

class FakeDirectoryHandle {
  kind = 'directory';
  store: FakeOpfsStore;
  constructor(store: FakeOpfsStore) {
    this.store = store;
  }

  async getDirectoryHandle() {
    return this;
  }

  async getFileHandle(name: string, { create = false } = {}) {
    if (!this.store.files.has(name)) {
      if (!create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      this.store.files.set(name, new Uint8Array(0));
    }
    return new FakeFileHandle(name, this.store);
  }

  async removeEntry(name: string) {
    // A browser that will not release a file (locked, or an OPFS error) — the case where the app
    // must not tell someone their copy was deleted.
    if (this.store.failDeletes) throw new Error('delete refused');
    if (!this.store.files.delete(name)) {
      throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
    }
  }

  async *entries(): AsyncGenerator<[string, FakeFileHandle]> {
    for (const name of [...this.store.files.keys()]) {
      yield [name, new FakeFileHandle(name, this.store)];
    }
  }
}

/**
 * Install a fake private file system on `navigator.storage`, and the `FileSystemFileHandle` global
 * the vault's support check reads. Returns the store so a test can look at, break, or empty it.
 */
export function installFakeOpfs({ quota = 10 * 1024 * 1024 * 1024, usage = 0 } = {}): FakeOpfsStore {
  const store: FakeOpfsStore = { files: new Map(), failWrites: false, failMidWrite: 0, failDeletes: false };
  const directory = new FakeDirectoryHandle(store);

  const globals = globalThis as unknown as { FileSystemFileHandle?: unknown; navigator?: object };
  globals.FileSystemFileHandle = FakeFileHandle;
  if (!globals.navigator) globals.navigator = {};
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: {
      getDirectory: vi.fn(async () => directory),
      estimate: vi.fn(async () => ({ usage, quota })),
      persist: vi.fn(async () => true),
      persisted: vi.fn(async () => false),
    },
  });

  return store;
}

export function uninstallFakeOpfs() {
  delete (globalThis as { FileSystemFileHandle?: unknown }).FileSystemFileHandle;
  if (globalThis.navigator) {
    Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: undefined });
  }
}
