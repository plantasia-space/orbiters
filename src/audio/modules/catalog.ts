// The modules this build offers: the registry the Studio and the edit runtime resolve slots
// through (MODULE_DESIGN_STANDARD.md §5, §10). Throwaways (faustTestGain) stay out, so nothing
// user-facing can pick them; the test note modules join only a development build that asks for
// them (devNoteModules.ts).

import { createModuleRegistry } from './registry';
import bitcrusherModule from './audio-effects/bitcrusher/latest';
import filtersModule from './audio-effects/filters/latest';
import parametricEqModule from './audio-effects/parametricEq/latest';
import multimodeFilterModule from './audio-effects/multimodeFilter/latest';
import compressorModule from './audio-effects/compressor/latest';
import limiterModule from './audio-effects/limiter/latest';
import saturatorModule from './audio-effects/saturator/latest';
import oneCompressorModule from './audio-effects/one/compressor/latest';
import oneLimiterModule from './audio-effects/one/limiter/latest';
import oneSaturatorModule from './audio-effects/one/saturator/latest';
import delayModule from './audio-effects/delay/latest';
import oneEchoModule from './audio-effects/one/echo/latest';
import reverbModule from './audio-effects/reverb/latest';
import oneReverbModule from './audio-effects/one/reverb/latest';
import chorusModule from './audio-effects/chorus/latest';
import oneChorusModule from './audio-effects/one/chorus/latest';
import flangerModule from './audio-effects/flanger/latest';
import oneFlangerModule from './audio-effects/one/flanger/latest';
import phaserModule from './audio-effects/phaser/latest';
import onePhaserModule from './audio-effects/one/phaser/latest';
import autoPannerModule from './audio-effects/autoPanner/latest';
import waveshaperModule from './audio-effects/waveshaper/latest';
import oneAutoPannerModule from './audio-effects/one/autoPanner/latest';
import tremoloModule from './audio-effects/tremolo/latest';
import stereoWidenerModule from './audio-effects/stereoWidener/latest';
import utilityModule from './audio-effects/utility/latest';
import channelModule from './audio-effects/channel/latest';
import bodyAxesModule from './audio-effects/bodyAxes/latest';
import frequencyShifterModule from './audio-effects/frequencyShifter/latest';
import pitchShifterModule from './audio-effects/pitchShifter/latest';
import vibratoModule from './audio-effects/vibrato/latest';
import scaleModule from './midi-effects/scale/latest';
import pitchModule from './midi-effects/pitch/latest';
import noteEchoModule from './midi-effects/noteEcho/latest';
import chordModule from './midi-effects/chord/latest';
import noteLengthModule from './midi-effects/noteLength/latest';
import velocityModule from './midi-effects/velocity/latest';
import midiMonitorModule from './midi-effects/midiMonitor/latest';
import randomModule from './midi-effects/random/latest';
import stepSequencerModule from './midi-effects/stepSequencer/latest';
import arpeggiatorModule from './midi-effects/arpeggiator/latest';
import drumSequencerModule from './midi-effects/drumSequencer/latest';
import axisNotesModule from './midi-effects/axisNotes/latest';
import audioPlayerModule from './instruments/audioPlayer/latest';
import granularModule from './instruments/granular/latest';
import subtractiveModule from './instruments/subtractive/latest';
import sidModule from './instruments/sid/latest';
import fmModule from './instruments/fm/latest';
import analogModule from './instruments/analog/latest';
import wavetableModule from './instruments/wavetable/latest';
import samplerModule from './instruments/sampler/latest';
import pitchedPercussionModule from './instruments/pitchedPercussion/latest';
import hybridDrumSynthModule from './instruments/hybridDrumSynth/latest';
import analogDrumSynthModule from './instruments/analogDrumSynth/latest';
import latentGeneratorModule from './midi-effects/latentGenerator/latest';
import { TEST_NOTE_MODULES, devNoteModulesEnabled } from './devNoteModules';

export const MODULE_CATALOG = createModuleRegistry([
  audioPlayerModule, granularModule, subtractiveModule, fmModule, analogModule, wavetableModule, sidModule, samplerModule, pitchedPercussionModule, analogDrumSynthModule, hybridDrumSynthModule, bitcrusherModule, filtersModule, parametricEqModule, multimodeFilterModule, compressorModule, limiterModule, saturatorModule, reverbModule, delayModule, chorusModule, flangerModule, phaserModule, frequencyShifterModule, pitchShifterModule, autoPannerModule, tremoloModule, stereoWidenerModule, utilityModule, channelModule, bodyAxesModule, waveshaperModule, vibratoModule,
  oneCompressorModule, oneLimiterModule, oneSaturatorModule, oneReverbModule, oneEchoModule, oneChorusModule, oneFlangerModule, onePhaserModule, oneAutoPannerModule, stepSequencerModule, arpeggiatorModule, drumSequencerModule, axisNotesModule, scaleModule, pitchModule, noteEchoModule, noteLengthModule, chordModule, velocityModule, midiMonitorModule, randomModule, latentGeneratorModule,
  ...(import.meta.env?.DEV && devNoteModulesEnabled() ? TEST_NOTE_MODULES : []),
]);

export default MODULE_CATALOG;
