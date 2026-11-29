import type { Context } from "@netlify/functions";

/** Cookie HttpOnly + Secure, inaccessible au JavaScript du navigateur. */
export function setSecureCookie(context: Context, name: string, value: string, maxAge: number) {
  context.cookies.set({ name, value, maxAge, path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
}

export function clearSecureCookie(context: Context, name: string) {
  context.cookies.set({ name, value: "", maxAge: 0, path: "/", httpOnly: true, secure: true, sameSite: "Lax" });
}
