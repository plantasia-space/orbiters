/**
 * @file src/audio/audioNodeUtils.ts
 * @description Small shared helpers for Web Audio nodes. Extracted from AudioEngineAdapter so the
 * multi-orbiter composition owner (`MultiOrbiterAudioHost`) and the per-voice adapter share ONE
 * definition instead of duplicating it (AGENTS: one canonical helper, no copies).
 */

/**
 * Force a node to stereo (2-channel, explicit) so the chain never collapses to mono when an upstream
 * node defaults to a single channel. Silently ignores a node that refuses the setting.
 * @param node (null — no-op).
 */
export function enforceStereo(node: AudioNode | null) {
  if (!node) return;
  const stereoConfig = {
    channelCount: 2,
    channelCountMode: 'explicit' as ChannelCountMode,
    channelInterpretation: 'speakers' as ChannelInterpretation,
  };
  try {
    if ('channelCount' in node) {
      node.channelCount = stereoConfig.channelCount;
    }
    if ('channelCountMode' in node) {
      node.channelCountMode = stereoConfig.channelCountMode;
    }
    if ('channelInterpretation' in node) {
      node.channelInterpretation = stereoConfig.channelInterpretation;
    }
  } catch (_) {
    // Ignore; some nodes may not expose these properties
  }
}
