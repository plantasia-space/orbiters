/**
 * Orchidea's suggestions in the Studio, about the Orbiter on stage: short labels, each putting a
 * full request in the text box. Two pools (`empty` under the welcome, `ongoing` under the last
 * answer) of 8-10 concrete requests; the panel shows 3 at random, never the same 3 twice in a row.
 * Edit freely; EN and ES side by side.
 */
import type { OrchideaSuggestions } from 'plantasia.space-orchidea/assistant/react';

export const STUDIO_SUGGESTIONS: Record<'en' | 'es', OrchideaSuggestions> = {
  en: {
    empty: [
      { label: 'Add a tape delay', prompt: 'Add a tape delay after the main sound, about a dotted eighth, with a little feedback and the mix low, so it echoes softly.' },
      { label: 'Map X to cutoff', prompt: 'Map the X axis to the filter cutoff of the main sound, dark on the left and bright on the right.' },
      { label: 'Give the drums swing', prompt: 'Give the drums more swing, around 60%, so the groove feels looser but still tight on the beat.' },
      { label: 'Set 92 BPM in D minor', prompt: 'Set the tempo to 92 BPM and the key to D minor, and keep every module in time and in key.' },
      { label: 'Make a cover', prompt: 'Make a cover image for this Orbiter that fits its sound and mood.' },
      { label: 'Add a warm pad', prompt: 'Add a warm, slow pad under the rest, low in the mix, playing the chords of the current key.' },
      { label: 'Explain this rack', prompt: 'Explain what each module in this rack does and how the sound flows through it, one line each.' },
      { label: 'Wider stereo', prompt: 'Make the sound wider in stereo without losing the low end in the middle.' },
      { label: 'Add a sidechain pump', prompt: 'Make the pad and bass duck under the kick, a gentle sidechain pump on every beat.' },
      { label: 'Map Y to reverb', prompt: 'Map the Y axis to the reverb mix: dry at the bottom, washed out at the top.' },
    ],
    ongoing: [
      { label: 'Undo the brightness', prompt: 'Take back the last change to the tone, keep everything else.' },
      { label: 'Add movement', prompt: 'Add slow movement to the sound: an LFO on the filter, about one cycle every two bars.' },
      { label: 'Tighten the low end', prompt: 'Tighten the low end: cut the rumble below 40 Hz and keep the kick and bass from clashing.' },
      { label: 'Try a new key', prompt: 'Move the whole Orbiter to F major and keep every part in key.' },
      { label: 'Map the Z axis', prompt: 'Map the Z axis to something that changes the sound clearly, and tell me what you chose.' },
      { label: 'Simplify the rack', prompt: 'Remove any module that adds little to the sound, and tell me what you removed.' },
      { label: 'Add a break', prompt: 'Make the drums drop out for two bars every eight, so there is a break.' },
      { label: 'Name it', prompt: 'Suggest three names for this Orbiter from how it sounds now, and set the one you like most.' },
      { label: 'What changed?', prompt: 'List what you changed in this Orbiter so far, one short line per change.' },
    ],
  },
  es: {
    empty: [
      { label: 'Añade un tape delay', prompt: 'Añade un tape delay después del sonido principal, a corchea con puntillo, con algo de realimentación y la mezcla baja, para que el eco sea suave.' },
      { label: 'Mapea X al corte', prompt: 'Mapea el eje X al corte del filtro del sonido principal, oscuro a la izquierda y brillante a la derecha.' },
      { label: 'Más swing en la batería', prompt: 'Dale más swing a la batería, alrededor del 60 %, para que el groove se suelte pero siga en el pulso.' },
      { label: '92 BPM en re menor', prompt: 'Pon el tempo a 92 BPM y la tonalidad en re menor, y mantén todos los módulos a tiempo y en tono.' },
      { label: 'Haz una portada', prompt: 'Haz una imagen de portada para este Orbiter que encaje con su sonido y su ánimo.' },
      { label: 'Añade un pad cálido', prompt: 'Añade un pad cálido y lento debajo del resto, bajo en la mezcla, tocando los acordes de la tonalidad actual.' },
      { label: 'Explica este rack', prompt: 'Explica qué hace cada módulo de este rack y cómo fluye el sonido entre ellos, una línea cada uno.' },
      { label: 'Estéreo más ancho', prompt: 'Haz el sonido más ancho en estéreo sin perder los graves en el centro.' },
      { label: 'Sidechain al bombo', prompt: 'Haz que el pad y el bajo se aparten bajo el bombo, un sidechain suave en cada pulso.' },
      { label: 'Mapea Y a la reverb', prompt: 'Mapea el eje Y a la mezcla de la reverb: seco abajo, muy lavado arriba.' },
    ],
    ongoing: [
      { label: 'Deshaz el brillo', prompt: 'Deshaz el último cambio de tono y deja todo lo demás.' },
      { label: 'Añade movimiento', prompt: 'Añade movimiento lento al sonido: un LFO en el filtro, un ciclo cada dos compases más o menos.' },
      { label: 'Ajusta los graves', prompt: 'Ajusta los graves: corta lo que retumba por debajo de 40 Hz y evita que el bombo y el bajo choquen.' },
      { label: 'Prueba otra tonalidad', prompt: 'Pasa todo el Orbiter a fa mayor y mantén cada parte en tono.' },
      { label: 'Mapea el eje Z', prompt: 'Mapea el eje Z a algo que cambie el sonido con claridad y dime qué elegiste.' },
      { label: 'Simplifica el rack', prompt: 'Quita los módulos que aportan poco al sonido y dime cuáles quitaste.' },
      { label: 'Añade un break', prompt: 'Haz que la batería desaparezca dos compases de cada ocho, para que haya un break.' },
      { label: 'Ponle nombre', prompt: 'Propón tres nombres para este Orbiter según cómo suena ahora y pon el que más te guste.' },
      { label: '¿Qué cambiaste?', prompt: 'Enumera lo que has cambiado en este Orbiter hasta ahora, una línea corta por cambio.' },
    ],
  },
};
