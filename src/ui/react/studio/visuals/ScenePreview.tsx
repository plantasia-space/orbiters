/**
 * @file src/ui/react/studio/visuals/ScenePreview.tsx
 * @description A visual module card's 3D preview: a plain 2D canvas the page's one preview stage draws a
 * still into (visual/scene/previewStage.ts), when the card mounts and each time its values change. No
 * renderer of its own, no animation. Off, it costs nothing: its last still (one if it has none), dimmed.
 */
import { memo, useEffect, useRef } from 'react';

import { useEngineScene } from '../../engine/EngineContext';
import { acquireScenePreview, PREVIEW_HEIGHT, PREVIEW_WIDTH, type PreviewStage } from '../../../../visual/scene/previewStage';
import type { SceneModuleDefinition } from '../../../../visual/scene/types';
import type { ParamValues } from '../../../../rack/types';

export const ScenePreview = memo(function ScenePreview({ definition, scene, device, off }: {
  definition: SceneModuleDefinition;
  /** The module's knobs as they run (defaults filled in) and, linked, its instrument's params (else empty). */
  scene: Readonly<ParamValues>;
  device: Readonly<ParamValues>;
  /** The module is off: the picture holds and dims. */
  off: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const stage = useRef<PreviewStage | null>(null);
  // The values the stage reads each frame: the latest render's.
  const values = useRef({ scene, device });
  values.current = { scene, device };

  const scene3d = useEngineScene();
  useEffect(() => {
    const held = acquireScenePreview();
    const element = canvas.current;
    stage.current = held.stage;
    return () => {
      if (element) held.stage.forget(element);
      stage.current = null;
      held.release();
    };
  }, []);

  const target = () => canvas.current && {
    canvas: canvas.current, definition, scene: () => values.current.scene, device: () => values.current.device,
    voice: () => scene3d.previewVoice(),
  };

  // A change of its values draws its still again; off, only the first still is drawn.
  // The effect its still was drawn with: off, another effect is still drawn once.
  const drawn = useRef<SceneModuleDefinition | null>(null);
  useEffect(() => {
    const at = target();
    if (!at || !stage.current || (off && drawn.current === definition)) return;
    stage.current.still(at);
    drawn.current = definition;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [definition, scene, device, off]);

  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  return (
    <canvas
      ref={canvas}
      width={Math.round(PREVIEW_WIDTH * ratio)}
      height={Math.round(PREVIEW_HEIGHT * ratio)}
      style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', opacity: off ? 0.35 : 1 }}
      aria-hidden
    />
  );
});
