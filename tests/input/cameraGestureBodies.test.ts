// @vitest-environment jsdom
/**
 * The screen is the camera's orbit on every body and in every panel: a drag, the wheel or a recenter
 * on the bare surface moves the X, Y and Z the camera reads — the World's active dimension, or the
 * picked Moon or Star dimension while the camera is on that body (one that has no axes yet leaves
 * the World's, as the camera does).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraController } from '../../src/input/CameraController';
import { setCameraAxes, setCameraFocus } from '../../src/world/cameraFocus';

function rig(dimensions: readonly string[] = ['EW::I', 'moon:I', 'moon:II']) {
  const surface = document.createElement('div');
  const world = {
    inputElement: surface,
    controls: { target: new THREE.Vector3() },
    camera: { position: new THREE.Vector3(0, 0, 2) },
    addRenderCallback: vi.fn(),
    removeRenderCallback: vi.fn(),
  };
  const deltas: { param: string; dim: string | null | undefined }[] = [];
  const sets: { param: string; dim: string }[] = [];
  const pm = {
    getNormalizedValue: (_name: string, dim?: string | null) => (dim == null || dimensions.includes(dim) ? 0.5 : null),
    addDeltaNormalized: (param: string, _delta: number, _src: unknown, _priority: number, dim?: string | null) => deltas.push({ param, dim }),
    addDeltaValue: vi.fn(),
    setDimensionValue: (param: string, dim: string) => sets.push({ param, dim }),
    setRawValue: vi.fn(),
    setNormalizedValue: vi.fn(),
  };
  const cc = new CameraController(world, pm, 'v1');

  // jsdom has no PointerEvent: the handlers are driven as the existing camera tests drive them.
  const handlers = cc as unknown as Record<'_onPointerDown' | '_onPointerMove' | '_onPointerUp', (e: unknown) => void>;
  const at = (x: number, y: number) => ({ pointerType: 'mouse', pointerId: 1, clientX: x, clientY: y, target: surface });
  const drag = () => { handlers._onPointerDown(at(100, 100)); handlers._onPointerMove(at(140, 80)); handlers._onPointerUp(at(140, 80)); };
  const wheel = () => surface.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
  const recenter = () => surface.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  return { cc, deltas, sets, drag, wheel, recenter };
}

const onMoon = (dim: string) => { setCameraFocus('v1', 'moon'); setCameraAxes('v1', dim); };

describe('the screen gesture on every body', () => {
  afterEach(() => {
    setCameraAxes('v1', null);
    setCameraFocus('v1', 'world');
  });

  it("drags and zooms the World's active dimension on the World", () => {
    const { cc, deltas, drag, wheel } = rig();
    drag();
    wheel();
    expect(deltas).toEqual([{ param: 'x', dim: null }, { param: 'y', dim: null }, { param: 'z', dim: null }]);
    cc.dispose();
  });

  it('drags, zooms and recenters the picked Moon dimension while the camera is on the Moon', () => {
    onMoon('moon:II');
    const { cc, deltas, sets, drag, wheel, recenter } = rig();
    drag();
    wheel();
    recenter();
    expect(deltas.map((d) => d.dim)).toEqual(['moon:II', 'moon:II', 'moon:II']);
    expect(sets).toEqual(['x', 'y', 'z'].map((param) => ({ param, dim: 'moon:II' })));
    cc.dispose();
  });

  it("leaves a picked dimension without axes to the World's, as the camera does", () => {
    onMoon('moon:III');
    const { cc, deltas, wheel } = rig();
    wheel();
    expect(deltas).toEqual([{ param: 'z', dim: null }]);
    cc.dispose();
  });
});
