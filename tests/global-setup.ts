import postgres from "postgres";
import { migrate } from "../scripts/migrate";

/** Rebuilds the test database schema from scratch once per test run. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://barber:barber@localhost:5432/barber_test";
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await sql.end();
  await migrate(url, () => {});
}
