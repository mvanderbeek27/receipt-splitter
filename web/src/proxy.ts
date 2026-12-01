import { NextResponse, type NextRequest } from "next/server";
import { PASSCODE_COOKIE, passcodeAccepted } from "@/lib/passcode";

// Every API route needs the household passcode cookie, except the one that sets it.
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/api/unlock") return NextResponse.next();
  if (passcodeAccepted(request.cookies.get(PASSCODE_COOKIE)?.value)) return NextResponse.next();
  return NextResponse.json({ error: "Wrong or missing household passcode.", needPasscode: true }, { status: 401 });
}

export const config = {
  matcher: "/api/:path*",
};
