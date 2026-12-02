# Orbiters — domain words

The words the code, the Studio and the docs share. Use them as written.

- **Body** — one of the three parts of an Orbiter: the **World**, the **Moon**, the **Star** (the main bus).
- **Dimension** — one of a body's up to three layers (I, II, III). Each has its own sound rack, its visual part, its axes and its toggles.
- **Slot** — a place in a dimension's sound rack, holding one module. Its id is stable and unique across the rack.
- **Axis** — one of a dimension's three continuous controls (X, Y, Z). Not "macro". It drives its mappings: a number over its range, or a switch past a flip point.
- **Toggle** — one of a dimension's on/off switches (three per line, X, Y, Z). It flips switches, or sets a number to a value.
- **Mapping** — what an axis or a toggle drives: a **mapping target** plus a parameter (or a switch). An axis on a number has its range (min, equilibrium, max) and curves; on a switch, a **flip point**. A toggle on a switch flips it (on, or off with `inverse`); on a number it sets a value (its maximum unless one is given). Either kind may drive either sort of control.
- **Mapping target** — what a mapping's `module` names. Five kinds, decoded once (`rack/targets.ts`); what each is called and how it reads is `audio/modules/mappingTargets.ts`'s, and how the voice drives it is `audio/modules/drivenTargets.ts`'s:
  - a **slot** (its module's parameters and its bypass);
  - a **Scene** (`<slotId>.scene`): the visual module a device adds to the 3D scene;
  - the **Main mix** (`mixer`): the Star's World and Moon levels;
  - a **body axis** (`world.I`, `moon.II`): another body's axis, driven by the Star's;
  - the **Ring** (`ring`): the scope ring around the World; its knobs map to axes (or take a toggle's value), its power to a toggle (or an axis's flip point).
- **Claim** — a mapping's hold on its parameter: one parameter, at most one driver, an axis or a toggle (the Ring is claimed per dimension, since each World dimension drives it while it shows).
- **Flip point** — where in an axis's travel (0 to 1, rest at 0.5) it flips a switch on: strictly above it, or strictly below with `inverse`. At the default middle an axis at rest leaves the switch off.
- **Look** — what a dimension shows of its own: colours, fonts, the Ring. A mapping moves a look's value and letting go returns it.
- **Scene** — see mapping target. A device's Scene follows its sound unless the dimension turns that off.
- **Driven target** — a mapping target as the voice runs it: the range an axis drives it over, the two values a toggle flips it between (or the number it reads and sets), how it reads and is written, and how it lets go once nothing drives it. The axis driver and the toggle driver take one resolver of them and know no kind.
- **Card** — a module's panel in the Studio's drawer (a sound module, a device's Scene, the Ring). Its controls are mappable the same way (`ui/react/studio/mappings/mappableCard.tsx`): a badge while map mode offers them, a tag and range while an axis drives them, a right-click menu.
- **Map mode** — the Mappings device's Map. It is **live** for a body and dimension while a Mappings device shows it and the dimension is on; then the stage's knobs pick and the cards' controls offer themselves to the picked axis or toggle.
