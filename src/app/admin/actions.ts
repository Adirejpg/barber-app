"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkPin, requireBarber, startSession } from "@/lib/auth";
import { sql } from "@/lib/db";
import {
  BookingError,
  barberBook,
  cancelById,
  getSettings,
  markNotification,
  markReminded,
  setAppointmentStatus,
} from "@/lib/scheduling";
import { isLocalDate, localToInstant } from "@/lib/time";

export async function loginAction(_prev: string | null, form: FormData): Promise<string | null> {
  const pin = String(form.get("pin") ?? "");
  if (!checkPin(pin)) {
    // Slow down guessing.
    await new Promise((r) => setTimeout(r, 1500));
    return "קוד שגוי";
  }
  await startSession();
  redirect("/admin");
}

export async function setStatusAction(id: number, status: "booked" | "no_show" | "completed") {
  await requireBarber();
  await setAppointmentStatus(id, status);
  revalidatePath("/admin");
}

export async function cancelApptAction(id: number) {
  await requireBarber();
  try {
    await cancelById(id, { notifyCustomer: true });
  } catch (e) {
    if (!(e instanceof BookingError)) throw e;
  }
  revalidatePath("/admin");
}

export async function walkInAction(_prev: string | null, form: FormData): Promise<string | null> {
  await requireBarber();
  const date = String(form.get("date") ?? "");
  const time = String(form.get("time") ?? "");
  const serviceId = Number(form.get("service"));
  const staffId = Number(form.get("staff"));
  if (!isLocalDate(date) || !/^\d{2}:\d{2}$/.test(time) || !serviceId || !staffId) return "חסרים פרטים";
  const s = await getSettings(sql);
  try {
    await barberBook({
      serviceId,
      staffId,
      start: localToInstant(date, time, s.time_zone),
      name: String(form.get("name") ?? ""),
      phone: String(form.get("phone") ?? ""),
    });
  } catch (e) {
    if (e instanceof BookingError) return e.message;
    throw e;
  }
  revalidatePath("/admin");
  return "ok";
}

export async function markMessageAction(id: number, status: "sent" | "skipped") {
  await requireBarber();
  await markNotification(id, status);
  revalidatePath("/admin");
}

export async function remindedAction(id: number, body: string) {
  await requireBarber();
  await markReminded(id, body);
  revalidatePath("/admin");
}
