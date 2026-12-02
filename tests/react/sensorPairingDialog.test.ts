// @vitest-environment jsdom
/**
 * The pairing dialog is the only place that knows it is on screen. When React takes it away while it
 * shows (its tile unmounts), it ends the pairing as a dismissal would, so neither the device manager
 * nor the assistant asking about the pairing believes it is still open.
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { EngineProvider } from '../../src/ui/react/engine/EngineContext';
import { createEngineContext } from '../../src/ui/react/engine/createEngineContext';
import { playRegistry } from '../../src/ui/react/engine/playCapabilities';
import { SensorPairingDialog } from '../../src/ui/react/regions/SensorPairingDialog';

// The dialog's chrome is the design library's; stand-ins keep this about the pairing, not the lib.
vi.mock('plantasia.space-design/react', () => {
  const passthrough = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children?: React.ReactNode }) => (open ? React.createElement('div', null, children) : null),
    DialogContent: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    Card: passthrough,
    CardHeader: passthrough,
    CardTitle: passthrough,
    CardDescription: passthrough,
    CardContent: passthrough,
  };
});
vi.mock('../../src/i18n/index', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getT: () => (key: string) => key,
}));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:,'), toCanvas: vi.fn(async () => {}), toString: vi.fn(async () => '') } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SensorPairingDialog', () => {
  it('ends the pairing when its tile goes away while it shows', () => {
    const webRtc = { notifyPairingClosed: vi.fn(), connectToSharedLocalSource: vi.fn(), requestDirectConnection: vi.fn() };
    const engine = createEngineContext({
      parameterManager: { getDimensionValue: () => null, getParameter: () => undefined, subscribe: () => {}, unsubscribe: () => {} } as never,
      webRtcProvider: () => webRtc as never,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(React.createElement(EngineProvider, { value: engine } as never, React.createElement(SensorPairingDialog))));
    act(() => {
      document.dispatchEvent(new CustomEvent('orbiters:sensor-pairing', {
        detail: { open: true, view: 'qr', reconnect: true, pairingInfo: 'https://pair', sources: [] },
      }));
    });
    expect(playRegistry().invokeSync('sensors.pairing', {})).not.toBeNull();

    act(() => root.unmount());

    expect(webRtc.notifyPairingClosed).toHaveBeenCalledTimes(1);
    expect(playRegistry().invokeSync('sensors.pairing', {})).toBeNull();
    host.remove();
  });
});
