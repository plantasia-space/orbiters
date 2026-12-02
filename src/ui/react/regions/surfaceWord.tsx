/**
 * @file src/ui/react/regions/surfaceWord.tsx
 * @description The buttons of a surface's header (Steps, Latent Space): a word, or an action's icon.
 */
import type { LucideIcon } from 'lucide-react';
import { Button } from 'plantasia.space-design/react';

/**
 * A button of the surface's header: lit while pressed, dimmed while it rests. With an `icon` it shows
 * the icon, its word the button's name (the actions: Store, Copy, Paste, Clear, Undo); without, the word.
 */
export function Word({ label, icon: Glyph, on, rest, phone, grow, hint, onPress }: { label: string; icon?: LucideIcon; on?: boolean; rest?: boolean; phone?: boolean; grow?: boolean; hint?: string; onPress?: () => void }) {
  return (
    <Button
      variant="ghost" size="sm" type="button" className="orbiters-react-ui__surface-word" data-phone={phone || undefined} data-grow={grow || undefined}
      data-icon={Glyph ? '' : undefined} aria-label={Glyph ? label : undefined}
      aria-pressed={on} disabled={rest} data-hint={hint ?? (Glyph ? label : undefined)} onClick={onPress}
    >
      {Glyph ? <Glyph aria-hidden /> : label}
    </Button>
  );
}
