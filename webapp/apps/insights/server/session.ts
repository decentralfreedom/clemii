// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The owner's session after a GitHub sign-in. Insights keeps no database, so
// the session is the cookie itself: the GitHub id, login and two times,
// signed with HMAC-SHA256 (INSIGHTS_SESSION_SECRET) in a __Host- cookie
// (HttpOnly, Secure, SameSite=Lax, whole origin). The limits are the CMS's,
// after OWASP's session guidance: 12 hours without use, a week at most. Every
// request checks the signature, both limits and the allowlist again, so
// removing an id from INSIGHTS_ADMIN_GITHUB_IDS ends its sessions at the next
// deploy, and rotating the secret ends every session at once. Signing out
// clears the cookie; a copied cookie stays valid until a limit or a rotation,
// the known trade-off of a session without server-side state.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

export const sessionCookie = "__Host-insights_session";
export const sessionDays = 7;
export const sessionIdleHours = 12;
/** A session's last use is written back at most this often, so most requests set no cookie. */
const touchAfterMs = 5 * 60_000;

export type Owner = { githubUserId: number; githubLogin: string };
type Payload = { id: number; login: string; issued: number; seen: number };

const sign = (secret: Buffer, body: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function encodeSession(secret: Buffer, owner: Owner, issued: number, seen: number) {
  const body = Buffer.from(JSON.stringify({ id: owner.githubUserId, login: owner.githubLogin, issued, seen } satisfies Payload)).toString("base64url");
  return `${body}.${sign(secret, body)}`;
}

/** The session in a cookie value if its signature holds and neither limit has passed. */
export function decodeSession(secret: Buffer, value: string | undefined, now: number): Payload | undefined {
  if (!value) return undefined;
  const [body, signature, extra] = value.split(".");
  if (!body || !signature || extra !== undefined) return undefined;
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return undefined;
  let payload: Payload;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Payload; } catch { return undefined; }
  if (!Number.isSafeInteger(payload.id) || typeof payload.login !== "string" || !Number.isFinite(payload.issued) || !Number.isFinite(payload.seen)) return undefined;
  if (payload.issued > now + 60_000 || now - payload.issued > sessionDays * 86_400_000) return undefined;
  if (now - payload.seen > sessionIdleHours * 3_600_000) return undefined;
  return payload;
}

const cookieOptions = (expires: Date) => ({ httpOnly: true, secure: true, sameSite: "Lax", path: "/", expires } as const);

export function startSession(context: Context, secret: Buffer, owner: Owner, now = Date.now()) {
  setCookie(context, sessionCookie, encodeSession(secret, owner, now, now), cookieOptions(new Date(now + sessionDays * 86_400_000)));
}

/** The signed-in owner of a request, refreshing the session's last use; undefined when none or not allowed. */
export function currentOwner(context: Context, secret: Buffer, allowed: Set<number>, now = Date.now()): Owner | undefined {
  const payload = decodeSession(secret, getCookie(context, sessionCookie), now);
  if (!payload || !allowed.has(payload.id)) return undefined;
  const owner = { githubUserId: payload.id, githubLogin: payload.login };
  if (now - payload.seen > touchAfterMs) {
    setCookie(context, sessionCookie, encodeSession(secret, owner, payload.issued, now), cookieOptions(new Date(payload.issued + sessionDays * 86_400_000)));
  }
  return owner;
}

export function endSession(context: Context) {
  deleteCookie(context, sessionCookie, { path: "/", secure: true });
  context.header("clear-site-data", '"cache", "cookies", "storage"');
}
