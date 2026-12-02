/** The modules harness page (harnesses/modules-harness.html). Boots like the module embed: no renderer, no world. */
import '../../audio/audioContextBoot';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';
import { initI18n } from '../../i18n/index';
import { ModulesHarness } from './ModulesHarness';
import '../../ui/catalogFonts';

await initI18n();
createRoot(document.getElementById('modules-harness-root')!).render(<StrictMode><ModulesHarness /></StrictMode>);
