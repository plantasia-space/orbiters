import { MODULE_MANIFEST } from './manifest';
import { granularHost } from './host';
import { audioPlayerModule } from '../../audioPlayer/v1/index';
import { densityText, granularScreen } from './screen';

/** The module definition (MODULE_DESIGN_STANDARD.md §9). The Player group reads as the Audio player's. */
export const granularModule = Object.freeze({
  id: MODULE_MANIFEST.id,
  version: MODULE_MANIFEST.version,
  kind: MODULE_MANIFEST.kind,
  manifest: MODULE_MANIFEST,
  host: granularHost,
  screen: granularScreen,
  track: true,
  flat: true,
  captions: audioPlayerModule.captions,
  formats: {
    ...audioPlayerModule.formats,
    grainDensity: densityText,
  },
  sides: audioPlayerModule.sides,
  snaps: audioPlayerModule.snaps,
  quantized: audioPlayerModule.quantized,
});

export default granularModule;
