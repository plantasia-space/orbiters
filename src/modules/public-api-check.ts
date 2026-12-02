import type * as Public from './public-api';
import type * as Actual from './index';

type Assert<T extends true> = T;
type Compatible<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Keep the declaration build input tied to runtime exports, including optional members. */
export type PublicExportsMatch = Assert<Compatible<typeof Public, typeof Actual>>;
export type CoreMatches = Assert<Compatible<Public.ModuleChainCore, Actual.ModuleChainCore>>;
export type CoreKeysMatch = Assert<Compatible<keyof Public.ModuleChainCore, keyof Actual.ModuleChainCore>>;
export type OptionsMatch = Assert<Compatible<Public.ChainOptions, Actual.ChainOptions>>;
export type SlotMatches = Assert<Compatible<Public.ChainSlot, Actual.ChainSlot>>;
