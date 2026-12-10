import { NextResponse } from "next/server";
import { auth } from "./server/auth";

export const proxy = auth((request) => {
  const role = request.auth?.user.role;
  const target = request.nextUrl.pathname;
  const allowed = role === "child" && target === "/room"
    || role === "parent" && target === "/parent/history";
  if (allowed) return NextResponse.next();

  const location = role === "child" ? "/room" : role === "parent" ? "/parent/history" : "/login";
  return NextResponse.redirect(new URL(location, request.url));
});

export const config = { matcher: ["/room", "/parent/history"] };
