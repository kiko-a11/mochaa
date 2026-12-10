import "server-only";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

function connect(pool: Pool) {
  return drizzle(pool, { schema });
}

export async function withDb<T>(operation: (db: ReturnType<typeof connect>) => Promise<T>): Promise<T> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const pool = new Pool({ connectionString });
  try {
    return await operation(connect(pool));
  } finally {
    await pool.end();
  }
}
