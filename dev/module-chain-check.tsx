/** Dev-only external-consumer proof. Not a build entry or an alternate module renderer. */
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from 'plantasia.space-design/react';
import 'plantasia.space-design/styles.css';
import { createChain, ModuleChain, initializeModuleFrame, type ModuleChainCore } from '../src/modules';

function ContractCheck() {
  const [chain, setChain] = useState<ModuleChainCore | null>(null);
  const [result, setResult] = useState('Choose an external input.');
  const [rms, setRms] = useState(0);
  const cleanup = useRef<() => void>(() => {});
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; cleanup.current(); }, []);
  const run = async (kind: 'oscillator' | 'buffer' | 'notes') => {
    const mine = ++generation.current;
    cleanup.current(); setChain(null); setResult('Building…'); setRms(0);
    const context = new AudioContext(); await context.resume();
    if (mine !== generation.current) { void context.close(); return; }
    const core = createChain(context, { modules: kind === 'notes' ? ['velocity', 'subtractive', 'delay'] : ['delay', 'reverb'] });
    let source: AudioScheduledSourceNode | null = null; let timer: ReturnType<typeof setInterval> | null = null;
    const output = context.createGain(); output.gain.value = 0.03;
    const analyser = context.createAnalyser();
    cleanup.current = () => {
      if (timer) clearInterval(timer);
      if (source) { try { source.stop(); } catch { /* already stopped */ } source.disconnect(); }
      core.allNotesOff(); core.output.disconnect(); core.dispose(); output.disconnect(); analyser.disconnect();
      setResult(`Disposed: caller context remains ${context.state}.`); void context.close();
    };
    try {
      await core.ready;
      if (mine !== generation.current) return;
      core.output.connect(output); output.connect(context.destination); core.output.connect(analyser);
      if (kind === 'oscillator') {
        const oscillator = context.createOscillator(); oscillator.frequency.value = 220;
        oscillator.connect(core.input); oscillator.start(); source = oscillator;
      } else if (kind === 'buffer') {
        const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = 0.5 * Math.sin(2 * Math.PI * 330 * i / context.sampleRate);
        const player = context.createBufferSource(); player.buffer = buffer; player.loop = true;
        player.connect(core.input); player.start(); source = player;
      } else {
        const strike = () => {
          const now = context.currentTime + 0.02;
          core.noteOn({ id: 'external-note', pitch: 60, velocity: 0.8, time: now, source: 'keys' });
          core.noteOff({ id: 'external-note', time: now + 0.25 });
        };
        strike(); timer = setInterval(strike, 1000);
      }
      setChain(core); setResult(`${kind}: caller context ${core.context === context ? 'preserved' : 'WRONG'}; output connected by host.`);
      const samples = new Float32Array(analyser.fftSize);
      // Diagnostics only; never schedules the chain's audio.
      const meter = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        setRms(Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length));
      }, 250);
      const dispose = cleanup.current; cleanup.current = () => { clearInterval(meter); dispose(); };
    } catch (error) {
      if (mine === generation.current) { cleanup.current(); setResult(String(error)); }
    }
  };
  return <main className="dark" style={{padding: 12, width: '100%', boxSizing: 'border-box'}}>
    <h1>External module-chain inputs</h1>
    <p>Caller-owned source, context, output and gain. Audio starts only after a button press.</p>
    <Button onClick={() => void run('oscillator')}>Oscillator input</Button>{' '}
    <Button onClick={() => void run('buffer')}>Buffer input</Button>{' '}
    <Button onClick={() => void run('notes')}>Note input</Button>{' '}
    <Button variant="outline" onClick={() => {generation.current++; cleanup.current(); setChain(null);}}>Dispose chain</Button>
    <p role="status">{result}</p><p data-testid="output-rms">Output RMS: {rms.toFixed(5)}</p>
    {chain ? <ModuleChain chain={chain} playing drawerHeight={328} /> : null}
  </main>;
}

if (import.meta.env.DEV) void initializeModuleFrame().then(() => createRoot(document.getElementById('root')!).render(<ContractCheck />));
