// Test glow: the Glow's halo under the tests' own manifest (see its manifest).

import type { SceneModuleDefinition } from '../../../scene/types';
import { create } from '../../glow/v1';
import { MODULE_MANIFEST } from './manifest';

const testGlowModule: SceneModuleDefinition = Object.freeze({ manifest: MODULE_MANIFEST, create });
export default testGlowModule;
