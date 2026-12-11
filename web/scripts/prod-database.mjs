import { endpoint, parseDatabase } from "./dev-database.mjs";

/** @param {NodeJS.ProcessEnv} env */
export function verifiedProductionDatabase(env = process.env) {
  try {
    if (env.VERCEL === "1" || env.CI || !env.PROD_DATABASE_URL || !env.DEV_DATABASE_URL) throw new Error();
    const prod = parseDatabase(env.PROD_DATABASE_URL);
    const dev = parseDatabase(env.DEV_DATABASE_URL);
    if (prod.host !== env.PROD_DATABASE_EXPECTED_HOST?.toLowerCase()
      || prod.name !== env.PROD_DATABASE_EXPECTED_NAME
      || prod.host !== endpoint(prod.host)
      || endpoint(prod.host) === endpoint(dev.host)
      || !["require", "verify-ca", "verify-full"].includes(prod.target.searchParams.get("sslmode"))
      || [...prod.target.searchParams.keys()].some((key) =>
        !["sslmode", "channel_binding"].includes(key) || prod.target.searchParams.getAll(key).length !== 1)) {
      throw new Error();
    }
    return { url: env.PROD_DATABASE_URL, host: prod.host, name: prod.name };
  } catch {
    throw new Error("Verified production and distinct development Neon endpoints are required.");
  }
}
