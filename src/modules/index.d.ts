// Generated from public-api.ts. Run npm run prepare; do not edit.
import * as i18next from 'i18next';
import { ReactElement } from 'react';
import { ModulePanelScreen, ModulePanelReading } from 'plantasia.space-design/react/module-components';
import { FaustDspMeta } from 'entangled-worlds-orbiters-shared/faust';

type PatternValues = Record<string, number>;
interface StepPattern {
    name?: string;
    values: PatternValues;
}
interface StepPatterns {
    v: 1;
    patterns: (StepPattern | null)[];
}

declare const BODY_KEYS: readonly ["world", "moon", "star"];
type BodyKey = (typeof BODY_KEYS)[number];
declare const DOMAINS: readonly ["sound", "visual"];
type Domain = (typeof DOMAINS)[number];
declare const LFO_IDS: readonly ["1x", "1y", "1z", "2x", "2y", "2z", "3x", "3y", "3z"];
type LfoId = (typeof LFO_IDS)[number];
declare const LFO_RATE_INS: readonly ["hz", "beats", "minimumCosmicLfo", "stellarLuminosityLsun", "frequencyCpd", "mass"];
type LfoRateIn = (typeof LFO_RATE_INS)[number];
declare const CURVES: readonly ["lin", "exp", "log"];
type Curve = (typeof CURVES)[number];
declare const PARAM_CURVES: readonly ["lin", "exp", "log", "symlog"];
type ParamCurve = (typeof PARAM_CURVES)[number];
declare const MODULE_KINDS: readonly ["generator", "midi", "instrument", "effect"];
type ModuleKind = (typeof MODULE_KINDS)[number];

type ParamValue = number | string | boolean;
type ParamValues = Record<string, ParamValue>;
type DrumHit = [voice: number, step: number, velocity: number, chance: number, ratchet: number, offset: number, tune?: number];
interface DrumBeat {
    bars: 1 | 2 | 4 | 8;
    hits: DrumHit[];
    name?: string;
}
interface DrumPattern {
    v: 1;
    beats: DrumBeat[];
}
type SlotPattern = DrumPattern | StepPatterns;

type PlaybackRequirement = 'none' | 'buffered';
type TrackBackend = 'stream' | 'buffer' | 'stretch';
interface ParameterLock {
    reason: string;
    unlock?: 'load-full-track';
    range?: readonly [number, number];
    plays?: string;
    hide?: string;
}
type InstrumentLocks = Readonly<Record<string, ParameterLock>>;
interface InstrumentAudioPort {
    readonly context: BaseAudioContext;
}
interface TransportSnapshot {
    following: boolean;
    followRatio: number;
    tempo: number | null;
    driftTrim: number;
}
interface InstrumentTransportPort {
    snapshot(): TransportSnapshot;
    subscribe(listener: () => void): () => void;
    heldTempo(bpm: number): number;
    proposeTempo(bpm: number): number;
}
interface GrainSettings {
    mix: number;
    density: number;
    sizeSec: number;
    semitones: number;
    shape: number;
    hold: number;
    position: number;
    spraySec: number;
    seek: number;
    reverse: number;
    spread: number;
}
interface InstrumentSourcePort {
    backend(): TrackBackend;
    speedPinned(): boolean;
    setRate(rate: number): void;
    setReverse(reverse: boolean): void;
    setSemitones(semitones: number): void;
    setCharacter(character: {
        formantSemitones: number;
        formantCompensation: boolean;
        tonalityHz: number;
    }): void;
    setGrains(settings: GrainSettings | null): void;
    route(node: AudioNode | null): void;
    subscribe(listener: () => void): () => void;
}
interface HostInstrumentPorts {
    audio: InstrumentAudioPort;
    transport: InstrumentTransportPort;
    source: InstrumentSourcePort;
}
interface InstrumentUnit {
    readonly output: AudioNode;
    setParam(key: string, value: ParamValue): void;
    restore(values: ParamValues): void;
    setBypass(bypass: number): void;
    locks(): InstrumentLocks;
    dispose(): void;
}
interface NoteOn {
    id: string;
    pitch: number;
    tune?: number;
    velocity: number;
    time: number;
    beat?: number;
    source: string;
}
interface NoteOff {
    id: string;
    time: number;
}
interface NoteExpression {
    bend: number;
    mod: number;
    pressure?: number;
}
interface NotesInstrumentUnit extends InstrumentUnit {
    noteOn(note: NoteOn): void;
    noteOff(note: NoteOff): void;
    allNotesOff(): void;
    setExpression(expression: Partial<NoteExpression>): void;
}
interface HostInstrumentFactory {
    requirement(values: ParamValues): PlaybackRequirement;
    createUnit(ports: HostInstrumentPorts, values: ParamValues): InstrumentUnit;
}

interface FaustArtifact {
    processorName: string;
    dspName: string;
    dspMeta: FaustDspMeta;
    paramAddresses: string[];
    wasmOf?: string;
    wasmBase64?: string;
    loadWasm?: () => Promise<string>;
    sampleSize: 2 | 4 | 8;
    chain?: {
        notes: FaustArtifact;
        instrument: FaustArtifact;
    };
}

declare const SCALES: Readonly<{
    readonly major: readonly [0, 2, 4, 5, 7, 9, 11];
    readonly minor: readonly [0, 2, 3, 5, 7, 8, 10];
    readonly dorian: readonly [0, 2, 3, 5, 7, 9, 10];
    readonly mixolydian: readonly [0, 2, 4, 5, 7, 9, 10];
    readonly lydian: readonly [0, 2, 4, 6, 7, 9, 11];
    readonly phrygian: readonly [0, 1, 3, 5, 7, 8, 10];
    readonly locrian: readonly [0, 1, 3, 5, 6, 8, 10];
    readonly wholeTone: readonly [0, 2, 4, 6, 8, 10];
    readonly halfWholeDiminished: readonly [0, 1, 3, 4, 6, 7, 9, 10];
    readonly wholeHalfDiminished: readonly [0, 2, 3, 5, 6, 8, 9, 11];
    readonly minorBlues: readonly [0, 3, 5, 6, 7, 10];
    readonly minorPentatonic: readonly [0, 3, 5, 7, 10];
    readonly majorPentatonic: readonly [0, 2, 4, 7, 9];
    readonly harmonicMinor: readonly [0, 2, 3, 5, 7, 8, 11];
    readonly harmonicMajor: readonly [0, 2, 4, 5, 7, 8, 11];
    readonly dorianSharp4: readonly [0, 2, 3, 6, 7, 9, 10];
    readonly phrygianDominant: readonly [0, 1, 4, 5, 7, 8, 10];
    readonly melodicMinor: readonly [0, 2, 3, 5, 7, 9, 11];
    readonly lydianAugmented: readonly [0, 2, 4, 6, 8, 9, 11];
    readonly lydianDominant: readonly [0, 2, 4, 6, 7, 9, 10];
    readonly superLocrian: readonly [0, 1, 3, 4, 6, 8, 10];
    readonly spanish8Tone: readonly [0, 1, 3, 4, 5, 6, 8, 10];
    readonly bhairav: readonly [0, 1, 4, 5, 7, 8, 11];
    readonly hungarianMinor: readonly [0, 2, 3, 6, 7, 8, 11];
    readonly hirajoshi: readonly [0, 2, 3, 7, 8];
    readonly inSen: readonly [0, 1, 5, 7, 10];
    readonly iwato: readonly [0, 1, 5, 6, 10];
    readonly kumoi: readonly [0, 2, 3, 7, 9];
    readonly pelogSelisir: readonly [0, 1, 3, 7, 8];
    readonly pelogTembung: readonly [0, 1, 5, 7, 8];
    readonly messiaen3: readonly [0, 2, 3, 4, 6, 7, 8, 10, 11];
    readonly messiaen4: readonly [0, 1, 2, 5, 6, 7, 8, 11];
    readonly messiaen5: readonly [0, 1, 5, 6, 7, 11];
    readonly messiaen6: readonly [0, 2, 4, 5, 6, 8, 10, 11];
    readonly messiaen7: readonly [0, 1, 2, 3, 5, 6, 7, 8, 9, 11];
}>;
type ScaleId = keyof typeof SCALES;
interface Tonality {
    root: number;
    scale: ScaleId | null;
}

interface Keymap {
    kind: 'pitched' | 'kit';
    range?: readonly [number, number];
    keys?: readonly KeyName[];
    layout?: 'gm-drums';
}
interface KeyName {
    key: number;
    name?: string;
    short?: string;
}

declare const SAMPLES_MESSAGE_TYPE = "ps-samples";
interface SamplesMessage {
    type: typeof SAMPLES_MESSAGE_TYPE;
    id: string;
    audio: Float32Array;
    starts: Int32Array;
    lengths: Int32Array;
    rate: number;
    tables: Float32Array;
}

interface LibraryZone {
    sample: string;
    lokey: number;
    hikey: number;
    root: number;
    lovel: number;
    hivel: number;
    rr: number;
    rrCount: number;
    gain: number;
    frames: number;
    rate: number;
    source: string;
    licence: string;
}
interface LibraryInstrument {
    id: string;
    name: string;
    from: string;
    tags: string[];
    channels: number;
    zones: LibraryZone[];
    bytes: number;
    layers: number;
    roundRobins: number;
    keymap: Keymap;
    preset?: Record<string, string | number>;
}
interface ZonePeaks {
    peaks: Float32Array;
    seconds: number;
}

type InstrumentLoad = {
    state: 'loading';
    ref: string;
    progress: number;
} | {
    state: 'ready';
    ref: string;
} | {
    state: 'failed';
    ref: string;
    note: string;
};
interface InstrumentHeld {
    ref: string;
    entry: LibraryInstrument;
    peaks: readonly ZonePeaks[];
}

declare const SCENE_GROUPS: readonly ["granular", "space", "wobble", "brightness", "grit", "position", "pitch", "time", "ring", "glow", "lens"];
type SceneGroup = (typeof SCENE_GROUPS)[number];

declare const PLANET_RATE_INS: readonly ["minimumCosmicLfo", "stellarLuminosityLsun", "frequencyCpd", "mass"];
type PlanetRateIn = (typeof PLANET_RATE_INS)[number];
type BodyRates = Readonly<Partial<Record<PlanetRateIn, number>>>;
interface LfoValues {
    rateIn: LfoRateIn;
    hz: number;
    beats: number;
    octave: number;
    shape: number;
    depth: number;
}

type LfoBankValues = Readonly<Record<string, number>>;
interface BarLength {
    n: number;
    d: number;
}
interface TransportMessage {
    epoch: number;
    running: boolean;
    positionBeats: number;
    beatsPerSec: number;
    loop: {
        start: number;
        end: number;
    } | null;
    atFrame: number;
    tempoBpm: number;
    bar: BarLength;
    launchGridBars?: number;
    secondsOrigin: number;
    sharedSeconds: boolean;
}

interface ClipProgramNote {
    id: string;
    pitch: number;
    start: number;
    length: number;
    velocity: number;
    chance: number;
}
interface ClipProgram {
    notes: ClipProgramNote[];
    loopStart: number;
    loopLength: number;
    looping: boolean;
    seed: number;
    dimension: string;
    grid?: readonly number[];
    origin?: {
        beat: number;
        start: number;
    };
}

interface ClockSource {
    dimension: string;
    numeral: string;
    generator: string;
    lanes: ReadonlyArray<{
        voice: number;
        name: string;
    }>;
    notes: boolean;
    off: boolean;
}
type ClockLanes = readonly number[] | 'notes';

declare const REACTIVITIES: readonly ["live", "structural"];
declare const MODULE_CATEGORIES: readonly ["one"];
type ModuleCategory = (typeof MODULE_CATEGORIES)[number];
declare const CONTROL_KINDS: readonly ["knob", "stepped", "box", "slider", "vslider", "knob-s", "keys", "amount"];
type Reactivity = (typeof REACTIVITIES)[number];
type ControlKind = (typeof CONTROL_KINDS)[number];
interface KnobSettings {
    origin?: 'start' | 'center';
    originValue?: number;
    sweep?: number;
    detent?: number;
    marks?: readonly number[];
    rose?: boolean;
}
interface ParamBase {
    key: string;
    caption: string;
    unit?: string | null;
    display?: string | null;
    reactivity: Reactivity;
    pattern?: true;
    mappable?: false;
    ui?: true;
    host?: true;
    follows?: FollowsTonality;
    monitor?: true;
    description?: string;
}
type When = Readonly<Record<string, readonly string[]>> | readonly Readonly<Record<string, readonly string[]>>[];
interface FollowsTonality {
    param: string;
    values: readonly string[];
    tonality: 'root' | 'scale';
    none?: string;
    note: string;
}
interface MappingShapeSuggestion {
    min?: number;
    equilibrium?: number;
    max?: number;
    curveLow?: Curve;
    curveHigh?: Curve;
}
interface MappingSuggestion extends MappingShapeSuggestion {
    byOption?: {
        param: string;
        options: Readonly<Record<string, MappingShapeSuggestion>>;
    };
}
interface NumberParam extends ParamBase {
    type: 'float' | 'int';
    min: number;
    max: number;
    default: number;
    step?: number;
    precision?: number;
    curve?: ParamCurve;
    knee?: number;
    control?: ControlKind;
    knob?: KnobSettings;
    mapping?: MappingSuggestion;
    na?: NotApplicable | readonly NotApplicable[];
    slot?: string;
    when?: When;
    program?: {
        constant: string;
        perVoice?: boolean;
    };
}
interface NotApplicable {
    param: string;
    values: readonly string[];
    and?: Readonly<Record<string, readonly string[]>>;
    note: string;
}
interface EnumParam extends ParamBase {
    type: 'enum';
    default: string;
    program?: {
        constant: string;
        values: Readonly<Record<string, number>>;
    };
}
interface TextParam extends ParamBase {
    type: 'text';
    default: string;
    maxLength: number;
}
type ModuleParam = NumberParam | EnumParam | TextParam;
interface ModuleEnumOption {
    value: string;
    icon?: string;
    text?: string;
    caption: string;
    name?: string;
    na?: NotApplicable;
}
interface ModuleGroupEnum {
    param: string;
    options: readonly ModuleEnumOption[];
    toggle?: boolean;
    enable?: boolean;
    menu?: boolean;
    above?: boolean;
    after?: boolean;
    row?: boolean;
    big?: boolean;
    cols?: number;
    maxRows?: number;
    when?: When;
}
interface ModuleStripPage {
    title: string;
    icon?: string;
    menu?: string;
    enable?: string;
    menus?: readonly string[];
    id?: string;
    params: readonly string[];
    hero?: string;
    cols?: number;
    compact?: {
        under: number;
        cols: number;
        beside?: boolean;
    };
    envelope?: ModuleGroupEnvelope;
    table?: ModuleTable;
}
interface ModuleStrip {
    pages: readonly ModuleStripPage[];
    toggle?: 'hexagon' | 'square';
    tabs?: boolean;
    steady?: boolean;
    labels?: 'selected';
    select?: 'screen';
}
interface ModuleTableColumn {
    caption: string;
    width?: number;
    fill?: boolean;
    icon?: string;
    lfo?: string;
}
interface ModuleTableRange {
    low: string;
    high: string;
}
interface ModuleTableRow {
    label: string;
    enable?: string;
    when?: When;
    cells: readonly (string | ModuleTableRange | null)[];
    of?: string;
    always?: true;
}
interface ModuleTable {
    columns: readonly ModuleTableColumn[];
    rows: readonly ModuleTableRow[];
    rowGap?: number | readonly [number, number];
    labelWidth?: number;
    rowHeight?: number;
    cellGap?: number;
    scroll?: boolean;
    inUse?: true;
}
interface ModuleShortcut {
    id: string;
    caption: string;
    options: readonly {
        value: string;
        text: string;
        caption: string;
        sets: ParamValues;
    }[];
    custom: {
        text: string;
        caption: string;
    };
}
declare const SURFACE_EDITORS: readonly ["steps", "arpeggio", "drums", "latent"];
type SurfaceEditor = (typeof SURFACE_EDITORS)[number];
interface ModuleGroup {
    id: string;
    caption: string;
    enum?: ModuleGroupEnum;
    enums?: readonly ModuleGroupEnum[];
    hero?: string;
    stack?: boolean;
    columns?: readonly (readonly string[])[];
    rows?: number;
    inline?: boolean;
    modeGrid?: number;
    modesBeside?: boolean;
    titleWhenRoom?: boolean;
    strip?: ModuleStrip;
    table?: ModuleTable;
    fold?: boolean;
    surface?: SurfaceEditor;
    onScreen?: true;
    envelope?: ModuleGroupEnvelope;
    width?: number;
    center?: {
        row: number;
    };
    params: readonly ModuleParam[];
}
type ModuleGroupEnvelope = ({
    stages: readonly [string, string, string, string];
    curves: readonly [string, string, string];
} | {
    stages: readonly [string, string];
    curves: readonly [string, string];
}) & {
    place?: 'above' | 'side';
    cells?: 'inline' | 'stacked' | 'knobs';
    width?: number;
    height?: number;
};
declare const PLAYERS: readonly ["drums", "generator"];
type Player = (typeof PLAYERS)[number];
declare const INSTRUMENT_PLAYS: readonly ["notes", "track"];
type InstrumentPlays = (typeof INSTRUMENT_PLAYS)[number];
declare const ASSET_KINDS: readonly ["sampleInstrument"];
type AssetKind = (typeof ASSET_KINDS)[number];
interface ModuleAsset {
    key: string;
    kind: AssetKind;
    caption: string;
    default: string;
}
interface ManifestBase {
    id: string;
    version: string;
    domain: Domain;
    kind: ModuleKind;
    type: string;
    label?: string | null;
    category?: ModuleCategory;
    groups: readonly ModuleGroup[];
    scene: SceneGroup | null;
    wetExport?: boolean;
    screen?: ModuleScreenPlaces;
    plays?: InstrumentPlays;
    releases?: readonly string[];
    notesMode?: NotesMode;
    lanesOut?: number | {
        param: string;
        add?: number;
    };
    latch?: string;
    assets?: readonly ModuleAsset[];
    bodies?: readonly BodyKey[];
}
declare const NOTES_MODES: readonly ["pitched", "kit"];
type NotesMode = (typeof NOTES_MODES)[number];
interface Placement {
    body: 'world' | 'moon' | 'star';
    dimension: string;
    stage: number;
    stageWidth: number;
}
declare const PLACEMENT_FIELDS: readonly ["body", "dimension", "stage", "stageWidth"];
type PlacementField = (typeof PLACEMENT_FIELDS)[number];
interface ModuleContextControl {
    key: string;
    from: PlacementField;
    values: Readonly<Record<string, number>>;
}
interface FaustModuleManifest extends ManifestBase {
    render: 'faust';
    dsp: {
        file: string;
        controls: Readonly<Record<string, string>>;
        lanes?: readonly string[];
    };
    context?: readonly ModuleContextControl[];
}
interface HostInstrumentManifest extends ManifestBase {
    render: 'host';
    kind: 'instrument';
    dsp?: never;
}
interface PlayerModuleManifest extends ManifestBase {
    render: 'player';
    kind: 'generator';
    player: Player;
    dsp?: never;
}
interface EngineModuleManifest extends ManifestBase {
    render: 'engine';
    kind: 'effect';
    dsp?: never;
}
interface ModuleScreenPlaces {
    topLeft?: string;
    topRight?: string;
    bottomLeft?: string;
    bottomRight?: string;
    rows?: boolean;
    single?: boolean;
    names?: Readonly<Record<string, string>>;
    crosshairs?: readonly {
        x: string;
        y: string;
        reverse?: readonly string[];
        toggle?: {
            x?: string;
            y?: string;
        };
        when?: When;
    }[];
    momentary?: readonly string[];
}
type ScreenParamSink = (key: string, value: number | string) => void;
type ScreenParamsSink = (values: Readonly<Record<string, number | string>>) => void;
type LatentState = 'loading' | 'ready' | 'offline' | 'missing' | 'unsupported';
type LatentHit = readonly [step: number, lane: number, velocity: number, offset?: number];
type LatentNote = readonly [step: number, length: number, key: number, velocity?: number];
interface LatentReading {
    state: LatentState;
    loop: {
        kind: 'drums';
        hits: readonly LatentHit[];
    } | {
        kind: 'melody';
        notes: readonly LatentNote[];
    } | null;
    steps?: number;
    swing?: number;
    voices?: readonly LatentVoiceReading[];
    grid?: readonly number[];
}
interface LatentVoiceReading {
    id: string;
    name: string;
    kind: 'drums' | 'chords' | 'line';
    to: string | null;
    loop: LatentReading['loop'];
}
interface PanelContext {
    body?: Placement['body'];
    moonDimensions?: readonly string[];
    glyphs?: Readonly<Partial<Record<'world' | 'moon' | 'star', unknown>>>;
    following?: boolean;
    tempo?: number | null;
    meter?: {
        n: number;
        d: number;
    };
    sampleRate?: number;
    trackLatencyMs?: number;
    tonality?: Tonality;
    clockSources?: readonly ClockSource[];
    notesIn?: readonly NoteTap[];
    events?: readonly MessageTap[];
    expression?: {
        bend: number;
        mod: number;
        sustain?: boolean;
    };
    notesOut?: readonly NoteTap[];
    history?: readonly {
        k: number;
        ago: number;
        fade?: number;
    }[];
    latent?: LatentReading;
    spots?: {
        at: readonly ({
            x: number;
            y: number;
            z: number;
        } | null)[];
        onPick: (index: number, here: {
            x: number;
            y: number;
            z: number;
        }) => {
            x: number;
            y: number;
            z: number;
        } | null;
    };
    transport?: {
        beats: number;
        running: boolean;
        bar: {
            n: number;
            d: number;
        };
        launchGridBars?: number;
        clock?: {
            count: number;
            beat: number;
            span: number;
        } | null;
    };
    patterns?: {
        view: 'notes' | 'patterns';
        content: StepPatterns | null;
        shift: boolean;
        onPick?: (n: number) => boolean;
        store?: () => boolean;
        onStore?: (patterns: StepPatterns) => void;
        onView?: (view: 'notes' | 'patterns') => void;
    };
    room?: number;
    note?: {
        t: number;
        off: number | null;
        key?: number;
    } | null;
    voices?: readonly {
        t: number;
        off: number | null;
        key: number;
        vel?: number;
    }[];
    wheel?: number;
    slot?: number;
    lowestHeld?: number | null;
    held?: readonly {
        key: number;
        vel: number;
        latched?: boolean;
    }[];
    device?: 'phone' | 'desktop';
    lanes?: {
        voices: number;
        upstream: number;
        was?: number;
    };
    lfoBank?: PanelLfoBank;
}
interface PanelLfoBank {
    lfos: Readonly<Record<LfoId, LfoValues>>;
    rateHz: Readonly<Record<LfoId, number>>;
    rateIns: readonly LfoRateIn[];
    bodyRates: BodyRates;
    dimensions?: number;
    place?: number;
}
interface KitPad {
    key: number;
    lanes: Readonly<Record<string, number>>;
    busy: number;
    choke: number;
    pitch?: KitPadPitch;
}
interface KitPadPitch {
    keys?: readonly string[];
    rates?: readonly string[];
    turns?: readonly {
        lane: string;
        amp: number;
        angle: number;
        gain: string;
        level: number;
        ring: string;
        decay: number;
    }[];
}
interface KitBodySection {
    id: string;
    title?: string;
    glyph?: string;
    hero?: string;
    keys: readonly string[];
    tier?: 'large' | 'medium' | 'small';
    rows?: number;
    step?: string;
}
interface KitBody {
    pads: number;
    kit: readonly KitBodySection[];
    sound: readonly KitBodySection[];
    key: (pad: number) => number;
    name: (values: ParamValues, pad: number) => string;
    defaultName: (pad: number) => string;
    nameLength: number;
    lit: (values: ParamValues, pad: number, seconds: number) => number;
}
interface NoteTap {
    k: number;
    v: number;
    age: number;
    t: number;
    rel?: number;
}
interface MessageTap {
    age: number;
    kind: 'on' | 'off' | 'cc' | 'bend' | 'touch';
    k?: number;
    v?: number;
    cc?: number;
    value?: number;
    ch?: number;
    src?: {
        kind: 'device' | 'keys' | 'capability' | 'room' | 'module' | 'clip';
        name?: string;
    };
}
interface RoutedNote {
    key: number;
    vel: number | null;
}
interface KeysView {
    root: number;
    mask: number;
    editable: boolean;
    held?: readonly number[];
}
type ParamReader = (value: number, values: ParamValues, context: PanelContext) => string;
interface GrainReading {
    positionSec: number;
    durationSec: number;
    pan: number;
    pitch: number;
    reversed: boolean;
    bornSec: number;
}
interface TrackReading {
    durationSec: number;
    playheadSec: number;
    pointerSec: number | null;
    nowSec: number;
    grains: readonly GrainReading[];
}
interface TrackWindow {
    from: number;
    span: number;
}
interface TrackView {
    wave: readonly number[] | null;
    reading: TrackReading | null;
    window?: TrackWindow | null;
    onWindow?: (next: (stored: TrackWindow | null) => TrackWindow | null) => void;
}
interface ModuleScreenOptions {
    bypassed?: boolean;
    owner?: object;
    context?: PanelContext;
    locks?: InstrumentLocks;
    format?: (param: NumberParam, value: number) => string;
    caption?: (param: ModuleParam) => string;
    onParamChange?: ScreenParamSink;
    onParamCommit?: ScreenParamSink;
    onParamsCommit?: ScreenParamsSink;
    pages?: Readonly<Record<string, number>>;
    onPageChange?: (groupId: string, index: number) => void;
    onAudition?: (key: number, velocity: number) => void;
    mappings?: Readonly<Record<string, {
        axis: string;
        range?: [number, number];
    }>>;
    switches?: Readonly<Record<string, string>>;
    playing?: boolean;
    spectrum?: readonly number[] | null;
    readings?: Readonly<Record<string, number>> | null;
    track?: TrackView | null;
    asset?: AssetView | null;
}
interface AssetView {
    load: InstrumentLoad | null;
    held: InstrumentHeld | null;
    inRoom?: boolean;
}
interface DefinitionBase {
    id: string;
    version: string;
    kind: ModuleKind;
    migrate?: (params: ParamValues, fromVersion: string) => {
        params: ParamValues;
        renames?: Record<string, string>;
        scales?: Record<string, number>;
    };
    authoring?: {
        deprecated?: boolean;
        legacyLabel?: string;
    };
    screen?(values: ParamValues, options?: ModuleScreenOptions): ModulePanelScreen;
    formats?: Readonly<Record<string, ParamReader>>;
    readsTempo?: boolean;
    readsNotesOut?: boolean;
    sides?: Readonly<Record<string, ParamReader>>;
    routeNote?: (values: ParamValues, context: PanelContext, note: RoutedNote) => RoutedNote | null;
    keymap?: (values: ParamValues, context: PanelContext, assets: Readonly<Record<string, string>>) => Keymap;
    kit?: (values: ParamValues, context: {
        sampleRate: number;
    }) => readonly KitPad[];
    kitBody?: KitBody;
    picture?: boolean;
    notesReleased?: boolean;
    readsMessages?: boolean;
    keys?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => KeysView>>;
    hints?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => string>>;
    waves?: Readonly<Record<string, (values: ParamValues, context: PanelContext, width: number, height: number, note: {
        t: number;
        off: number | null;
    } | null) => {
        d: string;
        mark?: string;
    }>>;
    liveRanges?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => {
        value: number;
        text?: string;
    } | null>>;
    expression?: (values: ParamValues) => {
        mod: number;
        pressure: number;
    } | null;
    flashes?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => boolean>>;
    alsoSets?: Readonly<Record<string, (value: string, values: ParamValues) => ParamValues>>;
    placed?: Readonly<Record<string, (context: PanelContext) => boolean>>;
    named?: (context: PanelContext) => string;
    titles?: Readonly<Record<string, (context: PanelContext) => string>>;
    captions?: Readonly<Record<string, (values: ParamValues, context: PanelContext) => string>>;
    startValues?: (rack: {
        kit: boolean;
    }) => ParamValues;
    snaps?: Readonly<Record<string, (value: number, values: ParamValues) => number>>;
    quantized?: Readonly<Record<string, (values: ParamValues) => boolean>>;
    latency?: (values: ParamValues, body: 'world' | 'moon' | 'star', context: PanelContext) => number;
    flat?: boolean;
    width?: number;
    spread?: boolean;
    grow?: boolean;
    shortcuts?: Readonly<Record<string, ModuleShortcut>>;
    groupReadings?: Readonly<Record<string, (readings: Readonly<Record<string, number>>, values: ParamValues) => ModulePanelReading | null>>;
    spectrumFrequencies?: readonly number[];
    track?: boolean;
    capture?: {
        param: string;
        armed: (values: ParamValues) => boolean;
        take: (values: ParamValues, keys: readonly number[]) => Record<string, number | string>;
    };
}
interface FaustModuleDefinition extends DefinitionBase {
    manifest: FaustModuleManifest;
    dsp: FaustArtifact;
    host?: never;
    readings?: readonly string[];
}
interface HostInstrumentDefinition extends DefinitionBase {
    kind: 'instrument';
    manifest: HostInstrumentManifest;
    host: HostInstrumentFactory;
    dsp?: never;
}
interface PlayerModuleDefinition extends DefinitionBase {
    kind: 'generator';
    manifest: PlayerModuleManifest;
    dsp?: never;
    host?: never;
}
interface EngineModuleDefinition extends DefinitionBase {
    kind: 'effect';
    manifest: EngineModuleManifest;
    dsp?: never;
    host?: never;
}
type ModuleDefinition = FaustModuleDefinition | HostInstrumentDefinition | PlayerModuleDefinition | EngineModuleDefinition;

interface MusicalTimeReading {
    running: boolean;
    beats: number;
    beatsPerSec: number;
    tempoBpm: number;
    loop: {
        start: number;
        end: number;
    } | null;
    source?: {
        beats: number;
        loop: {
            start: number;
            end: number;
        } | null;
        lengthBeats: number;
    } | null;
    bar: BarLength;
    launchGridBars?: number;
    outputLatencySec?: number;
    sessionSec?: number | null;
}
interface MusicalTimeFeed {
    current(): TransportMessage | null;
    attach(node: AudioWorkletNode, dspMeta: FaustDspMeta, options?: {
        always?: boolean;
    }): () => void;
    update(options?: {
        jump?: boolean;
    }): void;
    subscribe(listener: () => void): () => void;
    setLfoBank(values: LfoBankValues): void;
    lfoBank(): LfoBankValues | null;
    lfoSeconds(): number;
    lfoLandings(): number;
    dispose(): void;
}

interface ReadingsTap {
    read(): Record<string, number> | null;
    dispose(): void;
}
declare function createReadingsTap(node: AudioWorkletNode, labels: readonly string[]): ReadingsTap;

type TapPlace = 'in' | number;

interface FaustNotesUnit extends NotesInstrumentUnit {
    heldNotes(): NoteOn[];
    soundingNotes(): NoteOn[];
    setSlotParam(slot: number, key: string, value: number): void;
    launchSlot(slot: number, values: Readonly<Record<string, number>> | null, atBeat?: number, done?: (inForce?: boolean) => void): void;
    setTonality(tonality: Tonality): void;
    recentNotes(): readonly RecentNote[];
    restrike(note: NoteOn): void;
    setClip(clip: ClipProgram | null): void;
    swapClip(clip: ClipProgram | null, atBeat: number, done?: (inForce?: boolean, fromBeat?: number) => void): void;
    cancelClipSwap(): void;
    setLatent(clip: ClipProgram | null): void;
    setDrums(drums: DrumsSlot | null): void;
    setDrumValues(values: ParamValues): void;
    setDrumPattern(pattern: DrumPattern): void;
    setDrumBypass(bypass: boolean): void;
    setClock(slot: number, clock: ClockSlot | null): void;
    setClockValues(slot: number, values: ParamValues): void;
    setClockPattern(slot: number, pattern: DrumPattern): void;
    setClockBypass(slot: number, bypass: boolean): void;
    setClockClip(slot: number, clip: ClipProgram | null): void;
    clockReading(slot: number): ClockReading | null;
    drumsReading(): DrumsView | null;
    hopNotes(place: TapPlace): HopNotes | null;
    carried(): Readonly<Record<number, readonly number[]>>;
    carry(slot: number, counts: readonly number[]): void;
    loadSamples(message: SamplesMessage): Promise<string | null>;
    setVoiceTail(seconds: number): void;
    setKit(pads: readonly KitPad[]): void;
    setTuned(on: boolean): void;
    ringingNotes(): NoteOn[];
    kitRing(): number;
    retire(): void;
}
interface DrumsView {
    beat: number;
    step: number;
    hits: number[];
    hitAt: number[];
    mutes: number;
    at: number;
}
interface DrumsSlot {
    slotId: string;
    pattern: DrumPattern;
    values: ParamValues;
    bypass: boolean;
}
interface ClockReading {
    count: number;
    beat: number;
    span: number;
}
type ClockSourceSlot = {
    kind: 'drums';
    drums: DrumsSlot;
} | {
    kind: 'clip';
    clip: ClipProgram | null;
} | {
    kind: 'steps';
    values: ParamValues;
    slot: number;
    bypass: boolean;
};
interface ClockSlot {
    dimension: string;
    source: ClockSourceSlot;
    lanes: ClockLanes;
    fallbackBeats: number;
    windowBeats: number;
    walk?: ParamValues | null;
    gate?: boolean;
}
interface HopNotes {
    sounding: readonly RecentNote[];
    recent: readonly RecentNote[];
}
interface RecentNote {
    key: number;
    velocity: number;
    at: number;
    off?: number;
}

declare function createSpectrumTap(context: BaseAudioContext, sourceNode: AudioNode | null, frequencies: readonly number[]): {
    read(): number[] | null;
    dispose(): void;
} | null;

interface ChainSlot {
    slotId: string;
    moduleId: string;
    params?: ParamValues;
    bypass?: number;
    pattern?: SlotPattern;
    assets?: Record<string, string>;
}
interface ChainOptions {
    modules: readonly (string | ChainSlot)[];
    set?: Readonly<Record<string, string>>;
    musicalTime?: MusicalTimeFeed;
    readTime?: () => MusicalTimeReading;
    hostPorts?: HostInstrumentPorts;
    dimension?: string;
    tonality?: Tonality;
}
interface ModuleChainCore {
    readonly context: BaseAudioContext;
    readonly dimension: string;
    readonly input: AudioNode;
    readonly output: AudioNode;
    readonly slots: readonly ChainSlot[];
    readonly definitions: readonly ModuleDefinition[];
    readonly ready: Promise<void>;
    noteOn(note: NoteOn): void;
    noteOff(note: NoteOff): void;
    allNotesOff(): void;
    setParam(slotId: string, key: string, value: ParamValue): void;
    setParams(values: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>): void;
    setBypass(slotId: string, bypass: number): void;
    setClip(clip: ClipProgram | null): void;
    target(): FaustNotesUnit | null;
    latentReading(): LatentReading | null;
    outputOf(slotId: string): AudioNode | null;
    spectrum(slotId: string, frequencies: readonly number[]): ReturnType<typeof createSpectrumTap> | null;
    readings(slotId: string, labels: readonly string[]): ReturnType<typeof createReadingsTap> | null;
    time(): MusicalTimeReading;
    tonality(): Tonality;
    setTonality(value: Tonality): void;
    updateTime(jump?: boolean): void;
    locks(): InstrumentLocks;
    lfoBank(): PanelLfoBank;
    subscribe(listener: () => void): () => void;
    version(): number;
    dispose(): void;
}
declare function createChain(context: BaseAudioContext, options: ChainOptions): ModuleChainCore;
declare function chainSlots(modules: ChainOptions['modules'], set?: ChainOptions['set']): ChainSlot[];
declare function checkChain(slots: readonly ChainSlot[]): void;
declare function ModuleChain(props: {
    chain: ModuleChainCore;
    playing?: boolean;
    drawerHeight?: number;
    track?: {
        reading(): TrackReading | null;
        wave(): readonly number[] | null;
    };
}): ReactElement;
declare function ModuleFrame(props: {
    query: string;
    dev?: boolean;
}): ReactElement;
declare function parseModuleQuery(search: URLSearchParams): {
    moduleIds: string[];
    set: Record<string, string>;
    source: string | null;
    dev: boolean;
} | null;
declare function setFaustCompilerBase(base?: string | null): void;
declare function initializeModuleFrame(): Promise<typeof i18next.default.t>;

export { ModuleChain, ModuleFrame, chainSlots, checkChain, createChain, initializeModuleFrame, parseModuleQuery, setFaustCompilerBase };
export type { ChainOptions, ChainSlot, ModuleChainCore };
