import { createChain, ModuleChain, ModuleFrame, type ChainOptions } from 'orbiters/modules';

declare const context: AudioContext;
const options: ChainOptions = { modules: ['velocity', 'subtractive', 'delay'], set: { '3.mix': '40' } };
const chain = createChain(context, options);
chain.noteOn({ id: 'external', pitch: 60, velocity: 0.8, time: context.currentTime, source: 'host' });
chain.setParams({ '3': { mix: 30 } });
ModuleChain({ chain, playing: true });
ModuleFrame({ query: '?embed=module&module=delay' });
void chain.ready.then(() => chain.dispose());
