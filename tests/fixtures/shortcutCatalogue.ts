// Orbiters' sections of the shortcut catalogue as the backend serves them, for tests: the app reads
// the catalogue from the backend at boot, and a test has no backend. `loadShortcutCatalogue()` puts it
// in force, as the first read would.
import { parseCatalogue, type ShortcutCatalogue } from 'entangled-worlds-orbiters-shared/shortcuts';
import { setShortcutCatalogueForTests } from '../../src/input/shortcutSettings';
export const SHORTCUT_CATALOGUE: ShortcutCatalogue = parseCatalogue({
"version": "fixture",
"sections": [
  {
    "id": "orbiters-play", "app": "orbiters", "appLabel": "Orbiters", "appNames": {"es": "Orbiters"}, "label": "Orbiters", "names": {"es": "Orbiters"}, "part": "Play", "partNames": {"es": "Tocar"},
    "groups": [
      {"id": "transport", "label": "Transport", "names": {"es": "Transporte"}},
      {"id": "view", "label": "View", "names": {"es": "Vista"}},
      {"id": "snapshots", "label": "Snapshots", "names": {"es": "Instantáneas"}},
      {"id": "panels", "label": "Panels", "names": {"es": "Paneles"}},
      {"id": "orbiter", "label": "Orbiter", "names": {"es": "Orbiter"}}
    ],
    "heldKeys": ["a", "w", "s", "e", "d", "f", "t", "g", "y", "h", "u", "j", "k", "o", "l", "p", ";", "'", "z", "x", "c", "v"],
    "sheet": [
      {"id": "transport", "label": "Transport", "names": {"es": "Transporte"}, "rows": [
        {"id": "playPause", "label": "Play / pause", "names": {"es": "Reproducir / pausar"}, "actions": ["orbiters.play.transport.toggle"]},
        {"id": "playFromStart", "label": "Play from start", "names": {"es": "Reproducir desde el inicio"}, "actions": ["orbiters.play.transport.restart"]},
        {"id": "recHeld", "label": "REC while held", "names": {"es": "REC mientras se mantiene"}, "actions": ["orbiters.play.rec.hold"]},
        {"id": "recLatch", "label": "REC latch", "names": {"es": "REC fijo"}, "actions": ["orbiters.play.rec.toggle"]},
        {"id": "undo", "label": "Undo", "names": {"es": "Deshacer"}, "actions": ["orbiters.play.history.undo"]},
        {"id": "redo", "label": "Redo", "names": {"es": "Rehacer"}, "actions": ["orbiters.play.history.redo"]}
      ]},
      {"id": "view", "label": "View", "names": {"es": "Vista"}, "rows": [
        {"id": "dimensions", "label": "Dimension I · II · III", "names": {"es": "Dimensión I · II · III"}, "actions": ["orbiters.play.dimension.1", "orbiters.play.dimension.2", "orbiters.play.dimension.3"]},
        {"id": "bodies", "label": "World · Moon · Star", "names": {"es": "Mundo · Luna · Estrella"}, "actions": ["orbiters.play.body.world", "orbiters.play.body.moon", "orbiters.play.body.star"]},
        {"id": "snapshotRecall", "label": "Snapshot recall", "names": {"es": "Recuperar instantánea"}, "actions": ["orbiters.play.snapshot.recall.1", "orbiters.play.snapshot.recall.2", "orbiters.play.snapshot.recall.3", "orbiters.play.snapshot.recall.4", "orbiters.play.snapshot.recall.5", "orbiters.play.snapshot.recall.6", "orbiters.play.snapshot.recall.7", "orbiters.play.snapshot.recall.8", "orbiters.play.snapshot.recall.9", "orbiters.play.snapshot.recall.0"]},
        {"id": "snapshotStore", "label": "Snapshot store", "names": {"es": "Guardar instantánea"}, "actions": ["orbiters.play.snapshot.store.1", "orbiters.play.snapshot.store.2", "orbiters.play.snapshot.store.3", "orbiters.play.snapshot.store.4", "orbiters.play.snapshot.store.5", "orbiters.play.snapshot.store.6", "orbiters.play.snapshot.store.7", "orbiters.play.snapshot.store.8", "orbiters.play.snapshot.store.9", "orbiters.play.snapshot.store.0"]}
      ]},
      {"id": "panels", "label": "Panels", "names": {"es": "Paneles"}, "rows": [
        {"id": "jamming", "label": "Jamming", "names": {"es": "Jamming"}, "actions": ["orbiters.play.panel.jamming"]},
        {"id": "playback", "label": "Playback", "names": {"es": "Reproducción"}, "actions": ["orbiters.play.panel.playback"]},
        {"id": "cosmicLfo", "label": "Cosmic LFO", "names": {"es": "Cosmic LFO"}, "actions": ["orbiters.play.panel.cosmicLfo"]},
        {"id": "sensors", "label": "Sensors", "names": {"es": "Sensores"}, "actions": ["orbiters.play.panel.sensors"]},
        {"id": "midiLearn", "label": "MIDI learn", "names": {"es": "MIDI learn"}, "actions": ["orbiters.play.midiLearn"]},
        {"id": "performanceMode", "label": "Performance mode", "names": {"es": "Modo rendimiento"}, "actions": ["orbiters.play.performanceMode"]}
      ]}
    ],
    "actions": [
      {"id": "orbiters.play.transport.toggle", "label": "Play or pause", "names": {"es": "Reproducir o pausar"}, "defaultKeys": ["Alt?+Ctrl?+Meta?+Space"], "scope": "voice", "group": "transport"},
      {"id": "orbiters.play.transport.restart", "label": "Play from the beginning", "names": {"es": "Reproducir desde el principio"}, "defaultKeys": ["Shift+Alt?+Ctrl?+Meta?+Space"], "scope": "voice", "group": "transport"},
      {"id": "orbiters.play.rec.hold", "label": "Record while held", "names": {"es": "Grabar mientras se mantiene"}, "defaultKeys": ["KeyR"], "scope": "voice", "group": "transport", "command": false},
      {"id": "orbiters.play.rec.toggle", "label": "Rec on or off", "names": {"es": "Activar o desactivar Rec"}, "defaultKeys": ["Shift+KeyR"], "scope": "voice", "group": "transport"},
      {"id": "orbiters.play.history.undo", "label": "Undo", "names": {"es": "Deshacer"}, "defaultKeys": ["Mod+KeyZ"], "scope": "voice", "group": "transport"},
      {"id": "orbiters.play.history.redo", "label": "Redo", "names": {"es": "Rehacer"}, "defaultKeys": ["Mod+Shift+KeyZ", "Ctrl+Shift?+KeyY"], "scope": "voice", "group": "transport"},
      {"id": "orbiters.play.dimension.1", "label": "First dimension", "names": {"es": "Primera dimensión"}, "defaultKeys": ["Shift?+Digit1"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.dimension.2", "label": "Second dimension", "names": {"es": "Segunda dimensión"}, "defaultKeys": ["Shift?+Digit2"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.dimension.3", "label": "Third dimension", "names": {"es": "Tercera dimensión"}, "defaultKeys": ["Shift?+Digit3"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.body.world", "label": "World", "names": {"es": "Mundo"}, "defaultKeys": ["Shift?+KeyQ"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.body.moon", "label": "Moon", "names": {"es": "Luna"}, "defaultKeys": ["Shift?+KeyW"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.body.star", "label": "Star", "names": {"es": "Estrella"}, "defaultKeys": ["Shift?+KeyE"], "scope": "voice", "group": "view"},
      {"id": "orbiters.play.snapshot.recall.1", "label": "Recall snapshot 1", "names": {"es": "Recuperar instantánea 1"}, "defaultKeys": ["Alt+Digit1"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.2", "label": "Recall snapshot 2", "names": {"es": "Recuperar instantánea 2"}, "defaultKeys": ["Alt+Digit2"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.3", "label": "Recall snapshot 3", "names": {"es": "Recuperar instantánea 3"}, "defaultKeys": ["Alt+Digit3"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.4", "label": "Recall snapshot 4", "names": {"es": "Recuperar instantánea 4"}, "defaultKeys": ["Alt+Digit4"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.5", "label": "Recall snapshot 5", "names": {"es": "Recuperar instantánea 5"}, "defaultKeys": ["Alt+Digit5"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.6", "label": "Recall snapshot 6", "names": {"es": "Recuperar instantánea 6"}, "defaultKeys": ["Alt+Digit6"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.7", "label": "Recall snapshot 7", "names": {"es": "Recuperar instantánea 7"}, "defaultKeys": ["Alt+Digit7"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.8", "label": "Recall snapshot 8", "names": {"es": "Recuperar instantánea 8"}, "defaultKeys": ["Alt+Digit8"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.9", "label": "Recall snapshot 9", "names": {"es": "Recuperar instantánea 9"}, "defaultKeys": ["Alt+Digit9"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.recall.0", "label": "Recall snapshot 0", "names": {"es": "Recuperar instantánea 0"}, "defaultKeys": ["Alt+Digit0"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.1", "label": "Store snapshot 1", "names": {"es": "Guardar instantánea 1"}, "defaultKeys": ["Alt+Shift+Digit1"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.2", "label": "Store snapshot 2", "names": {"es": "Guardar instantánea 2"}, "defaultKeys": ["Alt+Shift+Digit2"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.3", "label": "Store snapshot 3", "names": {"es": "Guardar instantánea 3"}, "defaultKeys": ["Alt+Shift+Digit3"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.4", "label": "Store snapshot 4", "names": {"es": "Guardar instantánea 4"}, "defaultKeys": ["Alt+Shift+Digit4"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.5", "label": "Store snapshot 5", "names": {"es": "Guardar instantánea 5"}, "defaultKeys": ["Alt+Shift+Digit5"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.6", "label": "Store snapshot 6", "names": {"es": "Guardar instantánea 6"}, "defaultKeys": ["Alt+Shift+Digit6"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.7", "label": "Store snapshot 7", "names": {"es": "Guardar instantánea 7"}, "defaultKeys": ["Alt+Shift+Digit7"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.8", "label": "Store snapshot 8", "names": {"es": "Guardar instantánea 8"}, "defaultKeys": ["Alt+Shift+Digit8"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.9", "label": "Store snapshot 9", "names": {"es": "Guardar instantánea 9"}, "defaultKeys": ["Alt+Shift+Digit9"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.snapshot.store.0", "label": "Store snapshot 0", "names": {"es": "Guardar instantánea 0"}, "defaultKeys": ["Alt+Shift+Digit0"], "scope": "voice", "group": "snapshots"},
      {"id": "orbiters.play.panel.jamming", "label": "Jamming", "names": {"es": "Jamming"}, "defaultKeys": ["KeyA"], "scope": "voice", "group": "panels"},
      {"id": "orbiters.play.panel.playback", "label": "Playback", "names": {"es": "Reproducción"}, "defaultKeys": ["KeyS"], "scope": "voice", "group": "panels"},
      {"id": "orbiters.play.panel.cosmicLfo", "label": "Cosmic LFO", "names": {"es": "Cosmic LFO"}, "defaultKeys": ["KeyD"], "scope": "voice", "group": "panels"},
      {"id": "orbiters.play.panel.sensors", "label": "Sensors", "names": {"es": "Sensores"}, "defaultKeys": ["KeyF"], "scope": "voice", "group": "panels"},
      {"id": "orbiters.play.midiLearn", "label": "MIDI learn", "names": {"es": "MIDI learn"}, "defaultKeys": ["Shift?+KeyM"], "scope": "client", "group": "orbiter"},
      {"id": "orbiters.play.performanceMode", "label": "Performance mode", "names": {"es": "Modo rendimiento"}, "defaultKeys": ["Shift?+KeyP"], "scope": "client", "group": "orbiter"},
      {"id": "orbiters.play.screenCapture", "label": "Screen capture", "names": {"es": "Captura de pantalla"}, "defaultKeys": ["Shift+KeyC"], "scope": "client", "group": "orbiter"},
      {"id": "orbiters.play.share", "label": "Share", "names": {"es": "Compartir"}, "defaultKeys": ["Shift+KeyS"], "scope": "client", "group": "orbiter"},
      {"id": "orbiters.play.fullscreen", "label": "Fullscreen", "names": {"es": "Pantalla completa"}, "defaultKeys": ["Shift+KeyF"], "scope": "client", "group": "orbiter"},
      {"id": "orbiters.play.help", "label": "Keyboard shortcuts", "names": {"es": "Atajos de teclado"}, "defaultKeys": ["Shift?+Slash"], "scope": "client", "group": "orbiter", "command": false},
      {"id": "orbiters.play.commands", "label": "Commands", "names": {"es": "Comandos"}, "defaultKeys": ["Mod+KeyK"], "scope": "client", "group": "orbiter", "command": false}
    ]
  },
  {
    "id": "orbiters-studio", "app": "orbiters", "appLabel": "Orbiters", "appNames": {"es": "Orbiters"}, "label": "Orbiter Studio", "names": {"es": "Orbiter Studio"}, "part": "Orbiter Studio", "partNames": {"es": "Orbiter Studio"},
    "groups": [
      {"id": "studio", "label": "Studio", "names": {"es": "Estudio"}}
    ],
    "actions": [
      {"id": "orbiters.studio.undo", "label": "Undo", "names": {"es": "Deshacer"}, "defaultKeys": ["Mod+KeyZ"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.redo", "label": "Redo", "names": {"es": "Rehacer"}, "defaultKeys": ["Mod+Shift+KeyZ", "Ctrl+Shift?+KeyY"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.map", "label": "Map", "names": {"es": "Mapear"}, "defaultKeys": ["Shift+KeyM"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.save", "label": "Save", "names": {"es": "Guardar"}, "defaultKeys": ["Mod+KeyS"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.presets", "label": "Orbiter presets", "names": {"es": "Presets del Orbiter"}, "defaultKeys": ["Shift+KeyO"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.dock", "label": "Show or hide the Studio", "names": {"es": "Mostrar u ocultar el Estudio"}, "defaultKeys": ["Shift+KeyD"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.step.previous", "label": "Previous step", "names": {"es": "Paso anterior"}, "defaultKeys": ["BracketLeft"], "scope": "client", "group": "studio"},
      {"id": "orbiters.studio.step.next", "label": "Next step", "names": {"es": "Paso siguiente"}, "defaultKeys": ["BracketRight"], "scope": "client", "group": "studio"}
    ]
  }
]
})!;

export const ORBITERS_PLAY_ACTIONS = SHORTCUT_CATALOGUE.sections.find((section) => section.id === 'orbiters-play')!.actions;

export function loadShortcutCatalogue(): void {
  setShortcutCatalogueForTests(SHORTCUT_CATALOGUE);
}
