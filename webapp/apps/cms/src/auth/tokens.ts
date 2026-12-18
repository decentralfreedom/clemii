// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Bearer tokens for agents and scripts: 256 random bits, shown once, stored as
// a SHA-256 hash, limited by scopes and an optional expiry.
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Database } from "../db/client";
import { hashToken } from "./hash";
import { sessionUser } from "./sessions";
import { apiTokenScopes, apiTokens } from "../db/schema";
import { recordAudit } from "../audit/log";

/**
 * What a token may do. posts:* are the agents' and the website build's.
 * analytics:read reads numbers only (traffic, search, the blog's funnel,
 * links and annotations), never a post's text or a draft; links:write makes,
 * shortens and archives tracked links and annotations:write changes the
 * dashboard's annotations, nothing else. The Insights app holds those three.
 */
export const tokenScopes = ["posts:read", "posts:write", "posts:publish", "analytics:read", "links:write", "annotations:write"] as const;
export type TokenScope = (typeof tokenScopes)[number];

export { hashToken };

type TokenInput = { name: string; scopes: readonly TokenScope[]; expiresAt?: Date };
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Stores a new token within the caller's transaction; the token itself is returned once and never stored. */
export async function insertToken(tx: Transaction, input: TokenInput, actor: Actor) {
  const token = `hcms_${randomBytes(32).toString("base64url")}`;
  const [row] = await tx.insert(apiTokens).values({ name: input.name, expiresAt: input.expiresAt, tokenHash: hashToken(token) }).returning();
  await tx.insert(apiTokenScopes).values(input.scopes.map((scope) => ({ tokenId: row!.id, scope })));
  await recordAudit(tx, actor, "token.created", { tokenId: row!.id, subject: input.name });
  return { token, id: row!.id };
}

export async function createToken(db: Database, input: TokenInput, actor: Actor) {
  return (await db.transaction((tx) => insertToken(tx, input, actor))).token;
}

/** Ends a token at once; requests with it get 401 from then on. */
export async function revokeToken(db: Database, id: string, actor: Actor) {
  await db.transaction(async (tx) => {
    const [revoked] = await tx.update(apiTokens).set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)))
      .returning({ name: apiTokens.name });
    if (revoked) await recordAudit(tx, actor, "token.revoked", { tokenId: id, subject: revoked.name });
  });
}

/**
 * Who changes something: the signed-in owner (github:<login>, with the GitHub
 * id), a token (token:<name>, with its id), or the CMS itself (scheduler,
 * import). The name is what revisions and the audit log show; the ids tell a
 * renamed login or two tokens of one name apart.
 */
export type Actor = { name: string; tokenId?: string; githubUserId?: number };

/** The CMS acting on its own, such as the scheduler publishing a due post. */
export const systemActor = (name: string): Actor => ({ name });

/** Who sent a request: a token with its scopes and expiry, or the signed-in owner, who holds every scope. */
export type Caller = { actor: Actor; owner: boolean; scopes: readonly TokenScope[]; expiresAt: Date | null; tokenId: string | null };

/**
 * Every token acts for an agent, the owner's own included: what readers see
 * changes through a token only with the owner's approval (posts/service.ts).
 * The owner acts through the admin.
 */
export const isAgent = (actor: Actor) => actor.tokenId !== undefined;

export type AuthVariables = { actor: Actor; caller: Caller };

const unauthorized = { code: "unauthorized", message: "Sign in or send a bearer token." };

/** The caller of a request, or why it has none. A token's use is recorded as its last use. */
async function authenticate(db: Database, context: Context): Promise<Caller | { code: string; message: string }> {
  const header = context.req.header("authorization") ?? "";
  const token = /^Bearer (\S+)$/.exec(header)?.[1];
  if (!token) {
    const admin = await sessionUser(db, context);
    return admin
      ? { actor: { name: `github:${admin.githubLogin}`, githubUserId: admin.githubUserId }, owner: true, scopes: tokenScopes, expiresAt: null, tokenId: null }
      : unauthorized;
  }
  const [row] = await db.select().from(apiTokens).where(and(
    eq(apiTokens.tokenHash, hashToken(token)),
    isNull(apiTokens.revokedAt),
    or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date())),
  ));
  if (!row) return { code: "unauthorized", message: "The token is unknown, expired or revoked." };
  const granted = await db.select({ scope: apiTokenScopes.scope }).from(apiTokenScopes).where(eq(apiTokenScopes.tokenId, row.id));
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
  return {
    actor: { name: `token:${row.name}`, tokenId: row.id },
    owner: false,
    scopes: tokenScopes.filter((scope) => granted.some((grant) => grant.scope === scope)),
    expiresAt: row.expiresAt,
    tokenId: row.id,
  };
}

/**
 * Accepts a valid, unexpired, unrevoked bearer token that carries one of
 * `scopes`, or the signed-in admin, who holds every scope. Without a scope,
 * any caller.
 */
export function requireScope(db: Database, ...scopes: TokenScope[]) {
  return createMiddleware<{ Variables: AuthVariables }>(async (context, next) => {
    const caller = await authenticate(db, context);
    if (!("actor" in caller)) return context.json({ error: caller }, 401);
    if (scopes.length && !scopes.some((scope) => caller.scopes.includes(scope))) {
      return context.json({ error: { code: "forbidden", message: `The token lacks the ${scopes.join(" or ")} scope.` } }, 403);
    }
    context.set("actor", caller.actor);
    context.set("caller", caller);
    await next();
  });
}

/**
 * Only the signed-in owner: approvals are never a token's, whatever its scopes.
 * `refused` runs when a valid token tries, such as to record it in the audit log.
 */
export function requireOwner(db: Database, refused?: (context: Context, caller: Caller) => Promise<void>) {
  return createMiddleware<{ Variables: AuthVariables }>(async (context, next) => {
    const caller = await authenticate(db, context);
    if (!("actor" in caller)) return context.json({ error: caller }, 401);
    if (!caller.owner) {
      await refused?.(context, caller);
      return context.json({ error: { code: "owner_only", message: "Only the owner does this, signed in to the admin." } }, 403);
    }
    context.set("actor", caller.actor);
    context.set("caller", caller);
    await next();
  });
}
