/**
 * USD estimate from API usage. Prices checked 2026-12-07 on
 * https://platform.claude.com/docs/en/about-claude/pricing — update when they change.
 */
export const PRICES = {
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
} as const;

const SEARCH_USD = 10 / 1000;

export type Usage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  searches: number;
};

/** Unknown models (e.g. a server-side fallback) are priced at the highest known rate. */
export const costUsd = (u: Usage): number => {
  const p = PRICES[u.model as keyof typeof PRICES] ?? PRICES["claude-opus-5-5"];
  return (
    (u.inputTokens * p.input + u.outputTokens * p.output + u.cacheWriteTokens * p.cacheWrite + u.cacheReadTokens * p.cacheRead) / 1e6 +
    u.searches * SEARCH_USD
  );
};
