import { cookies } from "next/headers";
import { PASSCODE_COOKIE, passcodeAccepted } from "@/lib/passcode";

// Check the passcode a phone typed; if right, remember it in a cookie for a year.
export async function POST(request: Request) {
  // A passcode is a few characters; don't read a huge body.
  if (Number(request.headers.get("content-length") ?? 0) > 1024) return Response.json({ error: "That's too much data." }, { status: 413 });
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  const passcode = typeof body?.passcode === "string" ? body.passcode : "";
  // Slow down guessing a little.
  await new Promise((r) => setTimeout(r, 400));
  if (!passcodeAccepted(passcode)) return Response.json({ error: "That passcode isn't right." }, { status: 401 });
  (await cookies()).set(PASSCODE_COOKIE, passcode, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return Response.json({ ok: true });
}
