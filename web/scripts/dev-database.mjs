const allowedParameters = new Set(["sslmode", "channel_binding"]);
const allowedTls = new Set(["require", "verify-ca", "verify-full"]);

export function parseDatabase(value) {
  const target = new URL(value);
  const name = decodeURIComponent(target.pathname.slice(1));
  const host = target.hostname.toLowerCase();
  if (!["postgres:", "postgresql:"].includes(target.protocol) || !target.username
    || !host.endsWith(".neon.tech") || !/^[a-zA-Z0-9_.-]+$/.test(name)
    || (target.port && target.port !== "5432") || target.hash) {
    throw new Error("invalid development database target");
  }
  return { target, name, host };
}

export function endpoint(host) {
  return host.replace(/-pooler(?=\.)/, "");
}

/**
 * Verifies the configured Neon endpoint against the separately confirmed development identity.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
export function verifiedDevelopmentDatabase(env = process.env) {
  try {
    if (env.NODE_ENV === "production" || env.VERCEL === "1" || env.DEV_DATABASE_CONFIRM !== "development"
      || !env.DEV_DATABASE_URL || !env.DEV_DATABASE_EXPECTED_HOST || !env.DEV_DATABASE_EXPECTED_NAME) {
      throw new Error();
    }
    const { target, name, host } = parseDatabase(env.DEV_DATABASE_URL);
    if (host !== env.DEV_DATABASE_EXPECTED_HOST.toLowerCase() || name !== env.DEV_DATABASE_EXPECTED_NAME
      || !allowedTls.has(target.searchParams.get("sslmode") ?? "")
      || [...target.searchParams.keys()].some((key) =>
        !allowedParameters.has(key) || target.searchParams.getAll(key).length !== 1)) {
      throw new Error();
    }

    if (env.PROD_DATABASE_URL) {
      const production = parseDatabase(env.PROD_DATABASE_URL);
      if (endpoint(host) === endpoint(production.host) && name === production.name) throw new Error();
    }
    return env.DEV_DATABASE_URL;
  } catch {
    throw new Error("A separately verified development Neon database is required");
  }
}
