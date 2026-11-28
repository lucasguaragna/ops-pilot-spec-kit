/** USD per million tokens. */
export interface ModelPrice {
  promptPerMTok: number;
  completionPerMTok: number;
}

export type Prices = Readonly<Record<string, ModelPrice>>;

/**
 * Prices of the paid models this project runs on, keyed by the exact model name the provider
 * reports. A model that ends in `:free` needs no entry: it costs 0. A paid model with no entry is
 * counted as unpriced in the stats instead of being guessed.
 *
 * Empty on purpose: the model is chosen by `OPENROUTER_MODEL` in each person's `.env`, so the
 * repository has no model whose price it can state. Add an entry only with a price copied from the
 * provider's published pricing page, with the date you checked it in the comment.
 */
export const MODEL_PRICES: Prices = {};

/** Pure: `"free"` for a `:free` model, the table entry for a priced one, `undefined` for any other. */
export function priceOf(model: string, prices: Prices): ModelPrice | "free" | undefined {
  if (model.endsWith(":free")) return "free";
  return Object.hasOwn(prices, model) ? prices[model] : undefined;
}
