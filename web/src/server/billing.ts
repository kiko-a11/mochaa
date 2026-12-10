const nanosPerUsd = 1_000_000_000n;
const requiredReserve = 215_360_000n;

export function nanos(value: string): bigint {
  if (!/^\d{1,7}(?:\.\d{1,9})?$/.test(value)) throw new Error("invalid USD configuration");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * nanosPerUsd + BigInt(fraction.padEnd(9, "0"));
}

export function usd(value: bigint): string {
  return `${value / nanosPerUsd}.${(value % nanosPerUsd).toString().padStart(9, "0")}`;
}

export function budgetConfig() {
  const monthly = nanos(process.env.MONTHLY_API_BUDGET_USD ?? "3.00");
  const reservation = nanos(process.env.API_RESERVATION_USD ?? "0.21536");
  if (monthly <= 0n || reservation < requiredReserve) throw new Error("invalid budget bounds");
  return { monthly, reservation };
}

export function fee(input: unknown, output: unknown): bigint | null {
  if (typeof input !== "number" || typeof output !== "number"
    || !Number.isSafeInteger(input) || !Number.isSafeInteger(output) || input < 0 || output < 0) {
    return null;
  }
  return BigInt(input) * 1000n + BigInt(output) * 5000n;
}
