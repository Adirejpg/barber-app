import postgres from "postgres";

declare global {
  // eslint-disable-next-line no-var
  var __sql: postgres.Sql | undefined;
}

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return postgres(url, {
    max: 5,
    // Serverless-friendly: drop idle connections quickly.
    idle_timeout: 20,
    types: {
      // Keep `date` columns as plain 'YYYY-MM-DD' strings (local business dates).
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
    },
  });
}

// Reuse one pool across hot reloads in dev.
export const sql: postgres.Sql = globalThis.__sql ?? (globalThis.__sql = create());

export type Tx = postgres.TransactionSql | postgres.Sql;

/** Postgres error code raised by the no_overlap exclusion constraint. */
export const EXCLUSION_VIOLATION = "23P01";
export const UNIQUE_VIOLATION = "23505";

export function pgCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err
    ? String((err as { code: unknown }).code)
    : undefined;
}
