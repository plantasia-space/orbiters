import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { HOST_STAR_BODY_KEY } from '../../src/orbiter/play/setupStar';
import { createBodySceneCanvas } from '../../src/visual/scene/bodyCanvas';

describe("a body's scene canvas", () => {
  it('puts its overlay on the body while the scene turns', () => {
    const scene = new THREE.Scene();
    scene.rotation.y = 1;
    scene.updateMatrixWorld(true);
    // The Star's place, in world space.
    scene.userData[HOST_STAR_BODY_KEY] = (out: THREE.Vector3) => { out.set(3, 1, -2); return 2; };
    const canvas = createBodySceneCanvas({
      body: 'star',
      scene: scene as never,
      attach: (group) => scene.add(group as never),
      detach: (group) => scene.remove(group as never),
    });
    canvas.sync(0);
    const overlay = canvas.overlay as unknown as THREE.Group;
    expect(overlay.visible).toBe(true);
    expect(canvas.bodyRadius()).toBe(2);
    const at = overlay.getWorldPosition(new THREE.Vector3());
    expect(at.x).toBeCloseTo(3);
    expect(at.y).toBeCloseTo(1);
    expect(at.z).toBeCloseTo(-2);
    canvas.dispose();
    expect(overlay.parent).toBeNull();
  });
});
