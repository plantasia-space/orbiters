/**
 * Focusing the Star: the camera's orbit moves to the star system's barycenter, at the distance that
 * frames the whole system (scaled by the z macro), and stays on the world when there is no star.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { configureCameraAutomation } from '../../src/world/Scene';
import type { CameraFocus } from '../../src/world/cameraFocus';

function rig(
  focus: () => CameraFocus,
  axes: () => string | null = () => null,
  value: (name: string, dimensionId?: string | null) => number | null = () => 0.5,
  reset: (body?: CameraFocus) => void = () => {},
) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1.5, 0.1, 5000);
  camera.position.set(0, 0, 2);
  let frameCb: ((f: { nowSec: number; dtSec: number }) => void) | null = null;
  // The orbit's centre is copied here every frame (what the camera orbits, mid-trip too).
  const controls = { target: new THREE.Vector3() };
  const controller = {
    camera,
    scene,
    controls,
    addRenderCallback: (cb: typeof frameCb) => (frameCb = cb),
    removeRenderCallback: () => {},
  };
  const parameterManager = { subscribe: () => {}, getNormalizedValue: value };
  configureCameraAutomation(controller, parameterManager, () => 'stopped', focus, reset, axes);
  const run = (frames: number, dtSec = 0.5) => {
    for (let i = 0; i < frames; i++) frameCb?.({ nowSec: i * dtSec, dtSec });
  };
  return { scene, camera, run, centre: controls.target };
}

describe('camera focus on the Star', () => {
  it('orbits the barycenter at the framing distance', () => {
    const { scene, camera, run } = rig(() => 'star');
    const barycenter = new THREE.Vector3(10, 2, -5);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => {
      // The scene turns with the world, so the reader is asked every frame; any world position works.
      out.copy(barycenter);
      return 8;
    };
    run(60);
    // z at its start (radius 2 of 1..4) → the framing scaled by 1.35 + (0.75 − 1.35) · 2/3.
    const expected = 8 * (1.35 + (0.75 - 1.35) * (2 / 3));
    expect(camera.position.distanceTo(barycenter)).toBeCloseTo(expected, 2);
  });

  it('stays on the world when the world shows no star', () => {
    const { camera, run } = rig(() => 'star');
    run(60);
    expect(camera.position.length()).toBeCloseTo(2, 5);
  });

  it('travels back to the world when focus returns to it', () => {
    let focus: CameraFocus = 'star';
    const { scene, camera, run } = rig(() => focus);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.set(10, 2, -5), 8);
    run(60);
    focus = 'world';
    run(60);
    expect(camera.position.length()).toBeCloseTo(2, 3);
  });

  it('eases away from a star that is gone instead of snapping in to the world radius', () => {
    const { scene, camera, run } = rig(() => 'star');
    const barycenter = new THREE.Vector3(10, 2, -5);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.copy(barycenter), 8);
    run(60);
    const framed = camera.position.distanceTo(barycenter);
    delete scene.userData.hostStarFocus;
    run(1, 1 / 60);
    // One frame into the ease the camera is still out at (nearly) the system's range.
    expect(camera.position.distanceTo(barycenter)).toBeGreaterThan(framed * 0.9);
    run(120);
    expect(camera.position.length()).toBeCloseTo(2, 3);
  });

  it("dollies with the Star's own Z while the camera is on it, as the World's Z does", () => {
    // The Star's dimension I at its nearest; the World's axes are not read while the camera is out there.
    const { scene, camera, run } = rig(() => 'star', () => 'star:I', (name, dimensionId) => (dimensionId === 'star:I' && name === 'z' ? 1 : 0.5));
    const barycenter = new THREE.Vector3(10, 2, -5);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.copy(barycenter), 8);
    run(60);
    expect(camera.position.distanceTo(barycenter)).toBeCloseTo(8 * 0.75, 2);
  });

  it('keeps the camera on the Moon when the Star picked is not there', () => {
    let focus: CameraFocus = 'moon';
    const reset = vi.fn((body?: CameraFocus) => { focus = body ?? 'world'; });
    const { scene, run } = rig(() => focus, () => null, () => 0.5, reset);
    // One moon, as the moon builders make it: a `moonsGroup` holding one instanced sphere.
    const moons = new THREE.Group();
    moons.name = 'moonsGroup';
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial(), 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(3, 0, 0));
    moons.add(mesh);
    scene.add(moons);
    run(5);
    focus = 'star';
    run(1);
    expect(reset).toHaveBeenCalledWith('moon');
    expect(focus).toBe('moon');
  });

  it('starts from rest and takes longer the farther it goes', () => {
    const { scene, camera, run } = rig(() => 'star');
    const barycenter = new THREE.Vector3(10, 2, -5);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.copy(barycenter), 8);
    const start = camera.position.clone();
    const framed = 8 * (1.35 + (0.75 - 1.35) * (2 / 3));
    run(6, 1 / 60); // 0.1 s: barely moved
    expect(camera.position.distanceTo(start)).toBeLessThan(0.01);
    // ~11.4 units away: 2.5 s + 11.4 × 0.075 s ≈ 3.35 s. Still moving at 3 s, still from 3.4 s.
    run(174, 1 / 60);
    const at3 = camera.position.clone();
    run(6, 1 / 60);
    expect(camera.position.distanceTo(at3)).toBeGreaterThan(1e-4);
    run(24, 1 / 60);
    const at35 = camera.position.clone();
    run(6, 1 / 60);
    expect(camera.position.distanceTo(at35)).toBeLessThan(1e-9);
    expect(camera.position.distanceTo(barycenter)).toBeCloseTo(framed, 3);
  });

  it('never passes through the world on the way to a star behind it', () => {
    const { scene, camera, run } = rig(() => 'star');
    // The camera at +z, the star straight behind the world at −z: a straight path would cross it.
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.set(0, 0, -20), 4);
    let closest = Infinity;
    for (let i = 0; i < 300; i++) {
      run(1, 1 / 60);
      closest = Math.min(closest, camera.position.length());
    }
    // No world radius published: the shared default world's (0.5), never closer than 1.6 of it.
    expect(closest).toBeGreaterThanOrEqual(0.5 * 1.6 - 1e-9);
  });

  it('keeps clear of the world radius play mode publishes', () => {
    const { scene, camera, run } = rig(() => 'star');
    scene.userData.worldRadius = 0.9;
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.set(0, 0, -20), 4);
    let closest = Infinity;
    for (let i = 0; i < 300; i++) {
      run(1, 1 / 60);
      closest = Math.min(closest, camera.position.length());
    }
    expect(closest).toBeGreaterThanOrEqual(0.9 * 1.6 - 1e-9);
  });

  it('a pick mid-way never makes the camera jump', () => {
    let focus: CameraFocus = 'star';
    const { scene, camera, run } = rig(() => focus);
    const moons = new THREE.Group();
    moons.name = 'moonsGroup';
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial(), 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(3, 0, 0));
    moons.add(mesh);
    scene.add(moons);
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.set(10, 2, -5), 8);
    run(100, 1 / 60); // half way to the star, at the top of its arc
    focus = 'moon';
    let previous = camera.position.clone();
    let largest = 0;
    for (let i = 0; i < 240; i++) {
      run(1, 1 / 60);
      largest = Math.max(largest, camera.position.distanceTo(previous));
      previous = camera.position.clone();
    }
    // A frame's step stays a travel step (the old trip's arc fades out, it does not drop).
    expect(largest).toBeLessThan(0.25);
  });

  it('a pick mid-way goes on from where the camera is, never back towards the world', () => {
    let focus: CameraFocus = 'moon';
    const { scene, run, centre } = rig(() => focus);
    const moons = new THREE.Group();
    moons.name = 'moonsGroup';
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial(), 1);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(3, 0, 0));
    moons.add(mesh);
    scene.add(moons);
    // The Moon and the Star on the same side: the orbit's centre only ever moves out along +x.
    scene.userData.hostStarFocus = (out: THREE.Vector3) => (out.set(10, 0, 0), 8);
    run(36, 1 / 60); // 0.6 s towards the Moon
    focus = 'star';
    let x = centre.x;
    for (let i = 0; i < 300; i++) {
      run(1, 1 / 60);
      expect(centre.x).toBeGreaterThanOrEqual(x - 1e-9);
      x = centre.x;
    }
  });
});
