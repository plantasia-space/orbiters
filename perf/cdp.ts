/**
 * @file perf/cdp.ts
 * @description The few Chrome DevTools Protocol calls the perf runner needs, over Node's own
 * WebSocket (Node 20: `--experimental-websocket`): launch a browser, open a page, evaluate in it,
 * throttle its CPU, move a pointer. No puppeteer, no playwright: the audio bench launches Chrome
 * the same way.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

/** `CHROME_PATH` first, as the audio bench reads it, then the usual places. */
export function findChrome(): string {
  const found = [process.env.CHROME_PATH, ...CHROME_CANDIDATES].find((candidate): candidate is string => !!candidate && fs.existsSync(candidate));
  if (!found) throw new Error('[perf] no Chrome found (looked in: ' + CHROME_CANDIDATES.join(', ') + ')');
  return found;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Browser {
  process: ChildProcess;
  port: number;
  version: string;
  close(): Promise<void>;
}

export async function launchChrome({ headful }: { headful: boolean }): Promise<Browser> {
  const binary = findChrome();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'orbiters-perf-'));
  const flags = [
    // Chrome picks a free port and writes it into the profile: never someone else's browser.
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    // Audio starts without a gesture, and a page the runner is not looking at is not throttled.
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    // The local dev origin's certificate is self-issued.
    '--ignore-certificate-errors',
    ...(headful ? [] : ['--headless=new']),
    'about:blank',
  ];
  const child = spawn(binary, flags, { stdio: 'ignore' });
  let version = '';
  let port = 0;
  for (let tries = 0; tries < 100 && !version; tries += 1) {
    await sleep(100);
    try {
      port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
      const info = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { Browser: string };
      version = info.Browser;
    } catch {
      // Not up yet.
    }
  }
  if (!version) {
    child.kill();
    throw new Error('[perf] Chrome did not open its debugging port');
  }
  return {
    process: child,
    port,
    version,
    // Chrome writes its profile until it has exited; cleaning up never costs the run its results.
    close: async () => {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await Promise.race([exited, sleep(5000)]);
      try {
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
      } catch (error) {
        console.warn(`[perf] left the browser profile at ${profile}: ${String(error)}`);
      }
    },
  };
}

/** One page, driven over its own debugging socket. */
export class Page {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private listeners = new Map<string, ((params: unknown) => void)[]>();

  private constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown };
      if (message.id != null) {
        const waiting = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message));
        else waiting?.resolve(message.result);
      } else if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
      }
    });
  }

  static async open(browser: Browser): Promise<Page> {
    const target = (await (await fetch(`http://127.0.0.1:${browser.port}/json/new?about:blank`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const page = new Page(socket);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    return page;
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise<T>((resolve, reject) => this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject }));
  }

  /** The next `method` event, once. */
  once(method: string): Promise<unknown> {
    return new Promise((resolve) => {
      const listener = (params: unknown) => {
        this.listeners.set(method, (this.listeners.get(method) ?? []).filter((l) => l !== listener));
        resolve(params);
      };
      this.listeners.set(method, [...(this.listeners.get(method) ?? []), listener]);
    });
  }

  /** Runs `expression` in the page and returns its (awaited) value as JSON. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`[perf] page threw: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result.value as T;
  }

  async navigate(url: string): Promise<void> {
    const loaded = this.once('Page.loadEventFired');
    await this.send('Page.navigate', { url });
    await loaded;
  }

  cpu(rate: number): Promise<unknown> {
    return this.send('Emulation.setCPUThrottlingRate', { rate });
  }

  /** A phone's viewport: the Studio and the play UI are laid out mobile-first. */
  viewport({ width, height, deviceScaleFactor, mobile }: { width: number; height: number; deviceScaleFactor: number; mobile: boolean }): Promise<unknown> {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile });
  }

  /**
   * A real pointer drag, from (x, y) by (dx, dy), in `steps` moves one frame apart (~60 Hz, as a
   * finger reports): the browser's own input path, event dispatch and hit testing included.
   */
  async drag({ x, y, dx, dy, steps, stepMs = 16 }: { x: number; y: number; dx: number; dy: number; steps: number; stepMs?: number }): Promise<void> {
    const mouse = (type: string, px: number, py: number, buttons: number) =>
      this.send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    await mouse('mouseMoved', x, y, 0);
    await mouse('mousePressed', x, y, 1);
    for (let i = 1; i <= steps; i += 1) {
      // Back and forth, so a long drag stays inside the control's range.
      const phase = Math.sin((Math.PI * 2 * i) / Math.max(steps, 1));
      await mouse('mouseMoved', x + dx * phase, y + dy * phase, 1);
      await sleep(stepMs);
    }
    await mouse('mouseReleased', x, y, 0);
  }

  close(): void {
    this.socket.close();
  }
}
