import type { ParamValues } from '../schema';

/**
 * The migrate of an instrument whose mod wheel went from one destination at a time (`modDest` +
 * `modAmount`) to an amount per destination (the instruments standard §3.3). `amountOf` names the
 * amount each old destination became, the first being the old default, whose amount rests at 50 %.
 * The stored pair becomes the matching amount and the others rest at 0, so a rack sounds as it did.
 * A mapping to `modAmount` follows it; `modDest` had none.
 */
export function wheelToAmounts(amountOf: Readonly<Record<string, string>>) {
  const [first] = Object.values(amountOf);
  return (params: ParamValues): { params: ParamValues; renames: Record<string, string> } => {
    const { modDest, modAmount, ...rest } = params;
    // Never touched: v1's default (the first destination at 50 %) is v2's.
    if (modDest === undefined && modAmount === undefined) return { params: rest, renames: {} };
    const target = amountOf[String(modDest)] ?? first;
    const amount = typeof modAmount === 'number' ? modAmount : 50;
    return {
      // The first amount's default is 50: another destination has to turn it off.
      params: { ...rest, ...(target === first ? {} : { [first]: 0 }), [target]: amount },
      renames: { modAmount: target },
    };
  };
}
