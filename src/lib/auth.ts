import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * Barber auth: one PIN, typed once per device. The cookie is an HMAC-signed
 * expiry timestamp so there is no session table to manage.
 */
const COOKIE = "barber_session";
const MAX_AGE_S = 60 * 60 * 24 * 365;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET must be set (16+ chars)");
  return s;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function checkPin(pin: string): boolean {
  const expected = process.env.ADMIN_PIN;
  if (!expected) return false;
  return safeEqual(pin.trim(), expected);
}

export async function startSession() {
  const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE_S);
  (await cookies()).set(COOKIE, `${exp}.${sign(exp)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE_S,
  });
}

export async function isBarber(): Promise<boolean> {
  const v = (await cookies()).get(COOKIE)?.value;
  if (!v) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || !safeEqual(sig, sign(exp))) return false;
  return Number(exp) > Date.now() / 1000;
}

export async function requireBarber() {
  if (!(await isBarber())) throw new Error("unauthorized");
}
