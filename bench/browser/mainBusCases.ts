/**
 * The voice's main bus (`src/audio/mainBus.ts`) as the bench measures it, with no module in it: the
 * bus alone (no Moon), an empty Moon, and a Moon holding a stage with its send at 0, against the
 * floor. The Moon's stage is a plain gain standing in for a chain, so what is measured is the bus,
 * separately from any effect in it. The send is a World dimension's Channel's in the app: here one
 * gain from the bench's source into the Moon's input, as that Channel wires it.
 */
import { createMainBus, type MainBusContext } from '../../src/audio/mainBus';

interface BusSetup {
  id: string;
  what: string;
  build(context: MainBusContext & BaseAudioContext): { input: AudioNode; output: AudioNode; label: string };
}

/** The bus with or without a Moon, its Moon holding one stage or none, its send where it is asked. */
function bus(moon: 'none' | 'empty' | 'stage', send = 1) {
  return (context: MainBusContext & BaseAudioContext) => {
    // A context that isn't running rewires at once: the bus is wired before the render starts.
    const main = createMainBus(context);
    // What feeds the World feeds the send too (a Channel's send, post its level, at unity).
    const input = context.createGain();
    input.connect(main.input);
    if (moon !== 'none') {
      main.setMoon(true);
      void main.setRouting('moon', [['I']]);
      if (moon === 'stage') {
        const stage = context.createGain();
        void main.attach('moon', 'I', { input: stage, output: stage }, 1);
      }
      const sendGain = context.createGain();
      sendGain.gain.value = send;
      input.connect(sendGain);
      sendGain.connect(main.moonInput('I'));
    }
    return { input, output: main.output, label: moon === 'none' ? 'no Moon' : moon === 'empty' ? 'empty Moon' : `Moon stage, send ${send}` };
  };
}

export const MAIN_BUS_SETUPS: readonly BusSetup[] = [
  { id: 'noMoon', what: 'The main bus with no Moon and an empty Star: the mixer only.', build: bus('none') },
  { id: 'emptyMoon', what: 'The main bus with an empty Moon: its branch stays disconnected.', build: bus('empty') },
  { id: 'moonSend0', what: 'A Moon holding one stage (a plain gain), its send at 0: the return stays wired for a tail.', build: bus('stage', 0) },
  { id: 'moonSend1', what: 'The same Moon at full send, for comparison.', build: bus('stage', 1) },
];
