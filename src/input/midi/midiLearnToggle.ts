/**
 * @file src/input/midi/midiLearnToggle.ts
 * @description The one MIDI-learn mode toggle. Lives outside Interaction.ts so surfaces
 * that boot with NO voice (the collection studio shell) can wire the M key without pulling
 * the per-voice interaction stack — learn mode itself is voice-independent (the controller
 * is a module singleton). Consumers import this directly; no window global needed.
 */
import { MIDIControllerInstance } from './MIDIController';
import { MIDI_SUPPORTED } from '../../config/Constants';

let midiToggleInFlight = false;

export async function toggleMidiLearnMode(): Promise<void> {
  if (!MIDI_SUPPORTED || !MIDIControllerInstance) {
    console.warn('[MIDI] Toggle requested, but controller is unavailable.');
    return;
  }
  if (midiToggleInFlight) {
    return;
  }
  midiToggleInFlight = true;
  try {
    if (!MIDIControllerInstance.isMIDIActivated) {
      // Silent: when access is refused, learn mode says so once, with an offer to turn MIDI on.
      await MIDIControllerInstance.activateMIDI({ silent: true });
      await MIDIControllerInstance.loadPersistedMappings();
    }
    if (MIDIControllerInstance.isMidiLearnModeActive) {
      MIDIControllerInstance.exitMidiLearnMode();
    } else {
      MIDIControllerInstance.enableMidiLearn();
    }
  } catch (error) {
    console.error('[MIDI] Failed to toggle MIDI Learn mode:', error);
  } finally {
    midiToggleInFlight = false;
  }
}
