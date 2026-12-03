"use server";

import { revalidatePath } from "next/cache";
import {
  BookingError,
  bookAppointment,
  cancelByToken,
  claimWaitlistOffer,
  joinWaitlist,
  leaveWaitlist,
  rescheduleByToken,
} from "@/lib/scheduling";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof BookingError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "משהו השתבש. נסו שוב בעוד רגע." };
  }
}

const toDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new BookingError("invalid_input", "שעה לא תקינה");
  return d;
};

export async function bookAction(input: {
  serviceId: number;
  staffId: number | null;
  start: string;
  name: string;
  phone: string;
}): Promise<ActionResult<{ token: string }>> {
  return run(async () => {
    const a = await bookAppointment({ ...input, start: toDate(input.start) });
    return { token: a.manageToken };
  });
}

export async function rescheduleAction(token: string, start: string): Promise<ActionResult<{ token: string }>> {
  return run(async () => {
    const a = await rescheduleByToken(token, toDate(start));
    return { token: a.manageToken };
  });
}

export async function cancelAction(token: string): Promise<ActionResult> {
  return run(async () => {
    await cancelByToken(token);
    revalidatePath(`/m/${token}`);
    return undefined;
  });
}

export async function joinWaitlistAction(input: {
  serviceId: number;
  staffId: number | null;
  date: string;
  fromTime: string;
  toTime: string;
  name: string;
  phone: string;
}): Promise<ActionResult> {
  return run(async () => {
    await joinWaitlist(input);
    return undefined;
  });
}

export async function claimAction(
  token: string,
  start: string,
  staffId: number,
): Promise<ActionResult<{ token: string }>> {
  return run(async () => {
    const a = await claimWaitlistOffer(token, toDate(start), staffId);
    return { token: a.manageToken };
  });
}

export async function leaveWaitlistAction(token: string): Promise<ActionResult> {
  return run(async () => {
    await leaveWaitlist(token);
    revalidatePath(`/w/${token}`);
    return undefined;
  });
}
