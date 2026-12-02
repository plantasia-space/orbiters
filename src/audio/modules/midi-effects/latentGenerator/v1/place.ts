/** A place in a Latent Generator's space: X, Y and Z as the parameters hold them, −100 … 100 %. */
export interface Place { x: number; y: number; z: number }

/** The place stored among `spots` that the point stands on now (to the whole percent), or −1. */
export const spotAt = (spots: readonly (Place | null)[], here: Place): number =>
  spots.findIndex((s) => !!s && Math.round(s.x) === Math.round(here.x) && Math.round(s.y) === Math.round(here.y) && Math.round(s.z) === Math.round(here.z));
