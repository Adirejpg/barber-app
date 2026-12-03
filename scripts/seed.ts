/**
 * Seeds a fresh database with one barber, a few services and a typical
 * Israeli week (Sun–Thu full day with lunch break, short Friday, closed Saturday).
 * Safe to run once; refuses if staff already exist.
 */
import postgres from "postgres";

export async function seed(url: string) {
  const sql = postgres(url, { max: 1 });
  try {
    const [{ count }] = await sql<{ count: number }[]>`SELECT count(*)::int AS count FROM staff`;
    if (count > 0) {
      console.log("staff already exist, skipping seed");
      return;
    }
    await sql.begin(async (tx) => {
      const [barber] = await tx<{ id: number }[]>`
        INSERT INTO staff (name) VALUES ('הספר') RETURNING id`;
      const services = await tx<{ id: number }[]>`
        INSERT INTO services (name, duration_min, price_display, sort_order) VALUES
          ('תספורת', 30, '₪70', 1),
          ('תספורת + זקן', 45, '₪90', 2),
          ('זקן', 15, '₪30', 3),
          ('תספורת ילד', 20, '₪50', 4)
        RETURNING id`;
      for (const s of services) {
        await tx`INSERT INTO staff_services (staff_id, service_id) VALUES (${barber.id}, ${s.id})`;
      }
      for (const weekday of [0, 1, 2, 3, 4]) {
        await tx`INSERT INTO working_hours (staff_id, weekday, start_time, end_time) VALUES
          (${barber.id}, ${weekday}, '09:00', '13:00'),
          (${barber.id}, ${weekday}, '14:00', '20:00')`;
      }
      await tx`INSERT INTO working_hours (staff_id, weekday, start_time, end_time)
               VALUES (${barber.id}, 5, '08:30', '14:00')`;
    });
    console.log("seeded");
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed(process.env.DATABASE_URL!).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
