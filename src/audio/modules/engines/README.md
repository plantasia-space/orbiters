# Engines

The code that runs modules — not modules themselves. One folder per technology:

- `faust/` — the FAUST host (`faustHost.ts`), the artifact contract (`faustArtifact.ts`), the
  per-voice composer (`voiceProgram.ts`), the on-save compiler (`faustCompiler.ts`), and the
  build output (`generated/`) written by `npm run faust:build` from every module's `.dsp`. Its block
  diagrams go to `docs/faust-diagrams/`, outside `src`: no app code reads them.
  Notes: `noteVoicesProcessor.ts` is the note layer inside the worklet (the allocator from
  `src/audio/notes/noteVoices.ts`, beside the DSP); `notesUnit.ts` is a notes instrument's main-thread side.

Another technology (native WebAssembly, AssemblyScript, …) gets its own folder here; the modules
stay sorted by kind either way.
