// Glow's layer: one summoned sprite around the body its dimension belongs to (World, Moon or Star), the
// same on the scene and on the preview stage. Its texture is built once at mount; a frame sets an
// opacity and a scale, and a halo too faint to see is not drawn.

import * as THREE from 'three';
import type { SceneQuality } from '../../../scene/cost';
import type { SceneCanvas, SceneEffect, SceneFrame, SceneModuleDefinition } from '../../../scene/types';
import { MODULE_MANIFEST } from './manifest';

const TEXTURE_SIZE: Readonly<Record<SceneQuality, number>> = { low: 64, mid: 128, high: 128 };
/** Below this the halo is not drawn at all. */
const INVISIBLE = 0.002;

function glowTexture(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d')!;
  const half = size / 2;
  const gradient = g.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, 'rgba(255,244,214,0.9)');
  gradient.addColorStop(0.35, 'rgba(255,214,150,0.35)');
  gradient.addColorStop(1, 'rgba(255,190,120,0)');
  g.fillStyle = gradient;
  g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export function create(canvas: SceneCanvas, quality: SceneQuality): SceneEffect {
  const texture = glowTexture(TEXTURE_SIZE[quality]);
  const material = new THREE.SpriteMaterial({
    map: texture, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(material);
  sprite.visible = false;
  sprite.name = 'sceneGlow';
  canvas.overlay.add(sprite);

  return {
    update(frame: SceneFrame) {
      const amount = Number(frame.scene.amount) / 100;
      const opacity = Math.max(0, Math.min(1, amount * frame.presence));
      sprite.visible = opacity > INVISIBLE;
      if (!sprite.visible) return;
      material.opacity = opacity;
      sprite.scale.setScalar(canvas.bodyRadius() * 2 * Number(frame.scene.size));
    },
    dispose() {
      canvas.overlay.remove(sprite);
      material.dispose();
      texture.dispose();
    },
  };
}

const glowModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default glowModule;
