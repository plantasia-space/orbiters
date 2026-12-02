# Embedded module chains

`orbiters/modules` exports the fixed audio core, `ModuleChain` panels, and the shared
`ModuleFrame` used by the local `embed.html` and hosted `/embed/module` route.

```ts
import { createChain, setFaustCompilerBase } from 'orbiters/modules';

setFaustCompilerBase('/faust/');
const chain = createChain(context, { modules: ['delay', 'reverb'], set: { '2.mix': '40' } });
await chain.ready;
externalSource.connect(chain.input);
chain.output.connect(hostOutput);
chain.setParam('1', 'mix', 30);
// Disconnect your source and output edges, then release the chain.
chain.dispose();
```

The caller owns the context, sources, output, level protection and playback gestures. The core
never connects to the destination, creates an audition source, or changes the context's state.
`ready` rejects and releases built units when construction fails or is cancelled by disposal.
An internal rejection handler makes cleanup safe before awaiting; awaiting `ready` still rejects.
Supply `hostPorts` for a track
instrument. Supply `musicalTime` and `readTime` to use the host's tempo and play state.

Notes chains follow World order: optional generator, MIDI effects, one instrument, then audio
effects. MIDI effects cannot run without an instrument. The shared rack validator enforces kind,
length and whole-chain note-lane limits. Effects-only chains accept any external Web Audio source.
Use `noteOn` / `noteOff` for a notes instrument; `setParams` validates a batch before applying it.
Unknown keys, non-finite/out-of-range numbers, fractional integers and invalid enum/text values
throw without changing any slot. URL numbers are parsed at the boundary, never silently clamped
in explicit chains. Legacy single-note-module auditions append their fixed source instrument and
limit the module's lanes-out parameter to its shared lane budget before validating the full chain.
The chain structure stays fixed for its lifetime. Bypass leaves units running.

The host must serve the package's `public/faust` compiler and worklet assets and `public/embed`
audition files. The package prepare step emits compiler assets before packaging. Panels need the
design library's styles. Initialize the frame's i18n with `initializeModuleFrame()`.
`ModuleFrame` is the audition host: it owns its app audio context's playback/sleep policy and
does not accept a caller context. For shared caller-owned audio use `createChain` plus `ModuleChain`.

URLs accept `module=delay,reverb&set=1.mix:30,2.mix:40`. Unprefixed keys address the first module.
The local Vite page alone enables `dev=1` audition helpers; the hosted frame keeps them disabled.
`ModuleChain` confines horizontal scrolling to its own panel box.
