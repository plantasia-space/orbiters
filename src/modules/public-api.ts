/** Declaration build input; consumers receive the bundled index.d.ts. */
import type { ReactElement } from 'react';
import type { ParamValue, ParamValues, SlotPattern } from '../rack/types';
import type { HostInstrumentPorts, InstrumentLocks, NoteOn, NoteOff } from '../audio/modules/instrumentHost';
import type { LatentReading, ModuleDefinition, PanelLfoBank, TrackReading } from '../audio/modules/schema';
import type { MusicalTimeFeed, MusicalTimeReading } from '../audio/modules/engines/faust/musicalTimeFeed';
import type { ClipProgram } from '../audio/modules/engines/faust/clipPlayer';
import type { FaustNotesUnit } from '../audio/modules/engines/faust/notesUnit';
import type { createReadingsTap } from '../audio/modules/engines/faust/faustHost';
import type { createSpectrumTap } from '../audio/levelTap';
import type { Tonality } from '../sync/tonality';

export interface ChainSlot { slotId: string; moduleId: string; params?: ParamValues; bypass?: number; pattern?: SlotPattern; assets?: Record<string, string> }
export interface ChainOptions {
  modules: readonly (string | ChainSlot)[]; set?: Readonly<Record<string, string>>;
  musicalTime?: MusicalTimeFeed; readTime?: () => MusicalTimeReading;
  hostPorts?: HostInstrumentPorts; dimension?: string; tonality?: Tonality;
}
export interface ModuleChainCore {
  readonly context: BaseAudioContext; readonly dimension: string;
  readonly input: AudioNode; readonly output: AudioNode;
  readonly slots: readonly ChainSlot[]; readonly definitions: readonly ModuleDefinition[];
  readonly ready: Promise<void>;
  noteOn(note: NoteOn): void; noteOff(note: NoteOff): void; allNotesOff(): void;
  setParam(slotId: string, key: string, value: ParamValue): void;
  setParams(values: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>): void;
  setBypass(slotId: string, bypass: number): void; setClip(clip: ClipProgram | null): void;
  target(): FaustNotesUnit | null; latentReading(): LatentReading | null; outputOf(slotId: string): AudioNode | null;
  spectrum(slotId: string, frequencies: readonly number[]): ReturnType<typeof createSpectrumTap> | null;
  readings(slotId: string, labels: readonly string[]): ReturnType<typeof createReadingsTap> | null;
  time(): MusicalTimeReading; tonality(): Tonality; setTonality(value: Tonality): void;
  updateTime(jump?: boolean): void; locks(): InstrumentLocks; lfoBank(): PanelLfoBank;
  subscribe(listener: () => void): () => void; version(): number; dispose(): void;
}
export declare function createChain(context: BaseAudioContext, options: ChainOptions): ModuleChainCore;
export declare function chainSlots(modules: ChainOptions['modules'], set?: ChainOptions['set']): ChainSlot[];
export declare function checkChain(slots: readonly ChainSlot[]): void;
export declare function ModuleChain(props: { chain: ModuleChainCore; playing?: boolean; drawerHeight?: number; track?: { reading(): TrackReading | null; wave(): readonly number[] | null } }): ReactElement;
export declare function ModuleFrame(props: { query: string; dev?: boolean }): ReactElement;
export declare function parseModuleQuery(search: URLSearchParams): { moduleIds: string[]; set: Record<string, string>; source: string | null; dev: boolean } | null;
export declare function setFaustCompilerBase(base?: string | null): void;
export declare function initializeModuleFrame(): Promise<typeof import('i18next').default.t>;
