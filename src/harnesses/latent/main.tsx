/** The Latent Generator harness page (harnesses/latent-harness.html): its screen and surface on fixture loops. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'plantasia.space-design/styles.css';
import '../../css/fonts.css';
import '../../ui/react/orbitersUI.css';
import { initI18n } from '../../i18n/index';
import { LatentHarness } from './LatentHarness';
import '../../ui/catalogFonts';

await initI18n();
createRoot(document.getElementById('latent-harness-root')!).render(<StrictMode><LatentHarness /></StrictMode>);
