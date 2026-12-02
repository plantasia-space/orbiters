/**
 * The module embed's page (`embed.html?embed=module&module=…`): a fixed chain, its panels and its sound,
 * for a page that frames it. Its own entry, like the offline and local pages, so a reader trying one
 * knob downloads the module's unit and its panel, never the app's renderer, world or session.
 */
// The audio context is decided first, as in Main.ts: its latency hint lands only at construction.
import '../../audio/audioContextBoot';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';
import { initI18n } from '../../i18n/index';
import { ModuleFrame } from './ModuleFrame';
import '../../ui/catalogFonts';

await initI18n();
const root = createRoot(document.getElementById('module-embed-root')!);

root.render(<StrictMode><ModuleFrame query={window.location.search} dev={import.meta.env.DEV} /></StrictMode>);
