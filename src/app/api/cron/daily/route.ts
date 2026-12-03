import { NextResponse, type NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { expireWaitlist, getSettings, sendReminders } from "@/lib/scheduling";
import { addDays, localDateOf } from "@/lib/time";

export const dynamic = "force-dynamic";

/** Daily job (see vercel.json): reminders for tomorrow + expire old waitlist entries. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const s = await getSettings(sql);
  const tomorrow = addDays(localDateOf(new Date(), s.time_zone), 1);
  const reminders = await sendReminders(tomorrow);
  const expired = await expireWaitlist();
  return NextResponse.json({ tomorrow, reminders, expired });
}
