import "server-only";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { Role } from "../shared/api-contract";
import { authenticateFamily, childSessionSeconds, expiryFor, hasActiveRole, isRole } from "./account";

declare module "next-auth" {
  interface User {
    role?: Role;
  }
  interface Session {
    user: { role?: Role };
  }
}

const { handlers, auth } = NextAuth({
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: childSessionSeconds },
  providers: [Credentials({
    credentials: { role: {}, password: { type: "password" } },
    authorize: authenticateFamily,
  })],
  callbacks: {
    jwt({ token, user }) {
      if (user && isRole(user.role)) {
        token.role = user.role;
        token.roleExpiresAt = expiryFor(user.role);
      }
      return hasActiveRole(token.role, token.roleExpiresAt) ? token : null;
    },
    session({ token }) {
      // Return only the verified role, with a non-sliding role-specific expiry.
      return {
        expires: new Date(token.roleExpiresAt as number).toISOString(),
        user: { role: token.role as Role },
      };
    },
  },
  logger: {
    error() { console.error("auth_error"); },
    warn() { console.warn("auth_warning"); },
    debug() {},
  },
});

export { auth, handlers };

export async function authenticatedRole(): Promise<Role | null> {
  const session = await auth();
  return hasActiveRole(session?.user.role, Date.parse(session?.expires ?? ""))
    ? session!.user.role!
    : null;
}
