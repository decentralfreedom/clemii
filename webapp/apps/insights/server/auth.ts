// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The owner's sign-in, the CMS's model (apps/cms/src/routes/auth.ts) with an
// OAuth App of Insights' own: GitHub's authorization code flow with state and
// PKCE (S256), as RFC 9700 recommends, through Arctic. No scope is requested:
// /user names the id and login without one, and the GitHub token is used once
// and dropped. Only ids in INSIGHTS_ADMIN_GITHUB_IDS get a session.
import { CodeChallengeMethod, OAuth2Client, generateCodeVerifier, generateState } from "arctic";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "./config";
import { endSession, startSession } from "./session";
import { signInPage } from "./sign-in-page";

const stateCookie = "__Host-insights_oauth_state";
const verifierCookie = "__Host-insights_oauth_verifier";
const nextCookie = "__Host-insights_oauth_next";
const githubAuthorize = "https://github.com/login/oauth/authorize";
const githubToken = "https://github.com/login/oauth/access_token";
const githubUser = "https://api.github.com/user";

/** Where to go after signing in: a path on this origin only, never another site. */
export const safeNext = (value: string | undefined) => (value && /^\/(?![/\\])/.test(value) ? value : undefined);

export type GitHubUser = { id: number; login: string };
/** Exchanges the code and reads the user; replaced in tests, which never reach GitHub. */
export type GitHubSignIn = (code: string, verifier: string) => Promise<GitHubUser>;

export function githubSignIn(config: Config): GitHubSignIn {
  const github = new OAuth2Client(config.github.clientId, config.github.clientSecret, `${config.publicUrl}/auth/github/callback`);
  return async (code, verifier) => {
    const tokens = await github.validateAuthorizationCode(githubToken, code, verifier);
    const response = await fetch(githubUser, {
      headers: { authorization: `Bearer ${tokens.accessToken()}`, accept: "application/vnd.github+json", "user-agent": "clemii-insights" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return await response.json() as GitHubUser;
  };
}

const failed = (context: Context, message: string, status: 400 | 403 = 400) => {
  context.header("cache-control", "no-store");
  return context.html(signInPage({ message, retry: true }), status);
};

export function authRoutes(config: Config, signIn: GitHubSignIn) {
  const github = new OAuth2Client(config.github.clientId, config.github.clientSecret, `${config.publicUrl}/auth/github/callback`);
  // Lax, not Strict: the callback is a top-level navigation from github.com.
  const flowCookie = { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: 600 } as const;
  const app = new Hono();

  app.get("/auth/github", (context) => {
    const state = generateState();
    const verifier = generateCodeVerifier();
    setCookie(context, stateCookie, state, flowCookie);
    setCookie(context, verifierCookie, verifier, flowCookie);
    const next = safeNext(context.req.query("next"));
    if (next) setCookie(context, nextCookie, next, flowCookie);
    else deleteCookie(context, nextCookie, { path: "/", secure: true });
    return context.redirect(github.createAuthorizationURLWithPKCE(githubAuthorize, state, CodeChallengeMethod.S256, verifier, []).toString());
  });

  app.get("/auth/github/callback", async (context) => {
    const code = context.req.query("code");
    const state = context.req.query("state");
    const expected = getCookie(context, stateCookie);
    const verifier = getCookie(context, verifierCookie);
    const next = safeNext(getCookie(context, nextCookie));
    for (const name of [stateCookie, verifierCookie, nextCookie]) deleteCookie(context, name, { path: "/", secure: true });
    if (!code || !state || !expected || !verifier || state !== expected) return failed(context, "The sign-in expired or did not start here.");
    let user: GitHubUser;
    try {
      user = await signIn(code, verifier);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", message: "GitHub sign-in failed", error: String(error) }));
      return failed(context, "GitHub did not confirm the sign-in.");
    }
    if (!config.allowedGithubIds.has(user.id)) {
      console.info(JSON.stringify({ level: "info", message: "Refused a sign-in", githubUserId: user.id }));
      return failed(context, "This GitHub account may not use clemii Insights.", 403);
    }
    startSession(context, config.sessionSecret, { githubUserId: user.id, githubLogin: user.login });
    console.info(JSON.stringify({ level: "info", message: "Owner signed in", githubLogin: user.login }));
    return context.redirect(next ?? "/");
  });

  app.post("/auth/sign-out", (context) => {
    endSession(context);
    return context.body(null, 204);
  });

  return app;
}
