export const MODEL = "claude-haiku-4-5-20251001";
export const MAX_OUTPUT_TOKENS = 3072;
export const CLIENT_OPTIONS = { maxRetries: 0, timeout: 30000 };
export const PRICING = { input: 1, output: 5, usdJpy: 160 };

export function estimateCost(input: number, output: number): number {
  return ((input * PRICING.input + output * PRICING.output) / 1_000_000) * PRICING.usdJpy;
}
